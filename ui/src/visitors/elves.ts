// Winter's visitors: Christmas elves. Who they are, what they say, and the odd jobs they do.
// (What a job is made of is in visit.ts; the moves and the shared jobs are in moves.ts.)

import { CREW, INK, NOTE, POST, RING, SPARK, STAR, blink, d, drift, dyed, fall, floats, fly, gone, grow, juggle, list, lob, nap, notes, pop, present, pulse, reach, rise, sparks, sweep, swing, throws, turn, twinkle, wipe } from "./moves.ts";
import { pick, type Cast, type Job, type Look, type Paint, type Part } from "./visit.ts";

// An elf: a green hat with a bobble and a red brim, ears out either side, rosy cheeks, a red
// tunic with a white collar and a belt, green stockings. Two frames for its legs.
const BODY = [
  "....W....",
  "....G....",
  "...GGG...",
  "..GGGGG..",
  ".RRRRRRR.", // the hat's brim
  ".ESKSKSE.", // ears, and eyes
  "..PSNSP..", // cheeks, and a nose
  "TTTCCCTTT", // shoulders, and the collar
  ".TBBYBBT.", // the belt, and its buckle
];
const ELF_PAINT: Paint = { W: "#f3f5f8", G: "#2f8f4a", R: "#d8382e", E: "#dd9c6c", S: "#f0b98a", K: "#14181f", P: "#ee9c8c", N: "#d9866a", T: "#c8402f", C: "#f3f5f8", B: "#2a1608", Y: "#ffd84a", L: "#2f8f4a", F: "#5a3a20" };

// ---------- What's said ----------

// As one turns up, more often than not...
const GREETINGS = [
  "Merry everything!", "Ho ho hello!", "Season's greetings!", "Happy holidays, boss!", "You're on the nice list.",
  "Warm wishes from the workshop!", "Good cheer, coming through!", "Mittens on, spirits up!", "Have a cracking Christmas!",
  "Smells like gingerbread in here.", "Cocoa's on at the Pole.", "Elf on shift. Carry on.", "Be merry! It's in my contract.",
  "Sleigh's double-parked. Quick one.", "Mind the tinsel!", "Peace on earth. And tidy pages.", "Yule love this.",
  "Nice list. I checked.", "Snow day! Sort of.", "Glad tidings! And snacks.", "Jingle all the way, boss.",
  "Deck the halls! I brought the deck.", "Fa la la la la. La la. La. La.", "Tis the season. Allegedly.", "Joy to the world! And to you.",
  "Tidings of comfort and biscuits.", "Don't mind me. Elf business.", "Workshop sent me. Don't ask.", "It's beginning to look a lot like it.",
  "Hope your stocking's a big one.", "Santa says hi. He's busy.", "The reindeer send their regards.", "Stay frosty.",
  "All is calm. All is bright. Mostly.", "Ears cold. Heart warm.", "Sugar plums, was it? Never tried one.", "Up on the housetop! Well. Down here.",
  "A partridge sends apologies.", "Five gold rings! No? Just me, then.", "Good king whatsit looked out.", "Feeling festive? Thought so.",
  "On the first day of Christmas: me.", "Chestnuts roasting somewhere.", "Twelve days. I work all of them.", "Believe. It helps the sleigh.",
  "Sleigh bells ring. Are you listening?", "Walking in a winter wonderpage.", "Let it snow. Let it snow. Enough now.", "Frosty says hello. He can't stay.",
  "Checked it twice. You're fine.", "Naughty? You? Never.", "Elves' honour: this won't take long.", "I come bearing whimsy.",
  "Bless this page and all who scroll it.", "Mulled anything going?", "Is that a mince pie? Asking for me.", "Short visit. Short elf.",
  "Wrap up warm out there.", "North Pole says hi. It's cold.", "Santa's little helper, helping.", "Good will to all. Even the linter.",
  "Hark! That's all. Just hark.", "Wassail! Whatever that is.", "Figgy pudding, anyone? No? Wise.", "Tinsel in my boots again.",
  "Away in a manger. Back in a minute.", "Dashing through the, er, page.", "Comfort and joy, as ordered.", "Silent night? Not with me about.",
  "Ding dong merrily, and so on.", "Rockin' around the status bar.", "Have yourself a merry little sprint.", "O come, all ye pixels.",
] as const;

// ---------- The drawings ----------

const WRAPS: Paint[] = [
  { R: "#d8382e", r: "#b32b23", Y: "#ffd84a" },
  { R: "#2f8f4a", r: "#246f39", Y: "#ffd84a" },
  { R: "#3b6ea8", r: "#2d5686", Y: "#f3f5f8" },
  { R: "#f3f5f8", r: "#c9ced8", Y: "#d8382e" },
];
const HEART = d(".R.R.", "RRRRR", "RRRRR", ".RRR.", "..R..");
const CANE = d(".RWR.", "W...W", "R...R", "....W", "....R", "....W");
const GINGER = d(".TTT.", ".kTk.", "TTWTT", ".TWT.", ".T.T.");
const TEDDY = d("n...n", "nnnnn", "nKnKn", "nnnnn", ".nnn.");
const ROBOT = d("..R..", "SSSSS", "SKSKS", "SSSSS", ".s.s.");
const DUCK = d(".YY..", "OYY..", ".YYYY", ".YYY.");
const BELL = d(".Y.", "YYY", "YYY", "yKy");
// Snow, with a shade to it so it shows on a light page.
const BALL = d("ww", "wL");
const SPLAT = d("..w.w..", ".wwww.w", "wwwwww.", ".wwwwww", "wwwwLw.", ".Lw.LL.", "..L....");
const PILE = d("...ww....", ".wwwwww..", "wwwwwwwww", "LLLLLLLLL");
const FLAKE = d("M.M.M", ".MMM.", "MMMMM", ".MMM.", "M.M.M");
// A snowman, from the top down in the four parts it's built in (the last is built first): a hat,
// a head with a carrot, a middle with a scarf, and the bottom.
const SNOWMAN = [d("..KKK..", ".KKKKK."), d("..www..", "..KwK..", "..wwOO."), d(".RRRRR.", ".wwwww.", ".wwKww."), d("wwwwwww", "wwwKwww", "wwwwwww", ".LLLLL.")];
// A tree in a red pot. Its baubles (a column, a row) go on one at a time in the crew's colours, and the star last.
const TREE = d("....G....", "...GGG...", "..GGGGG..", "...ggg...", "..GGGGG..", ".GGGGGGG.", "..ggggg..", ".GGGGGGG.", "GGGGGGGGG", "....N....", "...RRR...");
const BAUBLES = [[3, 2], [5, 4], [2, 5], [5, 7], [1, 8], [6, 8]] as const;
const LADDER = d("N.N", "NNN", "N.N", "NNN", "N.N", "NNN", "N.N", "NNN", "N.N", "NNN", "N.N");
const POLE = d(...Array<string>(15).fill("N"));
const MUG = d("nnnn.", "RRRRR", "RRRR.");
const PUFF = d(".L", "L.");
const DOOR = d("NNNNN", "NnnnN", "NnnnN", "NnnnN", "NnnYN", "NnnnN", "NnnnN", "NnnnN", "NnnnN");
const WREATH = d("GGG", "G.G", "GRG");
const SLED = d("RRRRRRRRRRR", "A.A.....A.A");
const BOOK = d("RRRR", "WWWW", "RRRR");
const STRIPED = d(".RW.", "W..R", "R..W", "...R", "...W", "...R", "...W");
const STOCKING = d("WWW.", "RRR.", "RRR.", "RRRR", "RRRR");
const WALLS = d("TTTTTTT", "TWTkTWT", "TTTkTTT");
const ROOF = d("....W....", "...WTW...", "..WTTTW..", ".WTTTTTW.", "WTTTTTTTW");
const RUDOLPH = d("N.N..N.N", ".NN..NN.", "..nnnn..", "..KnnK..", "..nnnn..", "..nRRn..", "...nn...");
const CARROT = d("GO.", ".OO");
const SMALL_HEART = d("R.R", "RRR", ".R.");
const SNIPS = d("A.A", ".A.", "n.n");
const BAUBLE = d(".Y.", "RRR", "RrR", ".R.");
const LOGS = d(".N...N.", "NNNNNNN");
const FLAMES = [d("..O..", ".OYO.", "OYYYO", ".OYO."), d(".O...", ".OO..", "OYYO.", ".OYYO")];
const TRAIN = d("......K..", "GGGG.RRR.", "GGGGYRRRR", "K.K..K.K.");
const BENCH = d("NNNNNNNNN", ".N.....N.", ".N.....N.");
const HAMMER = d("AAA", "AAA", ".n.", ".n.");
const SACK = d("..n..", ".NNN.", "NNNNN", "NNNNN", ".NNN.");
const COOKIES = [d(".TTT.", "TkTTT", "TTTkT", ".TTT."), d(".TT..", "TkT..", "TTTk.", ".TTT."), d(".....", "T....", ".T.k.", "T.T..")];
const LAMP = d("NNNN", "N..N", "N...", "N...", "N...", "N...", "N...", "N...", "N...", "N...");
const LANTERN = d("KKK", "YYY", "YYY", "KKK");
const POSTBOX = d(".RRRR.", "RRRRRR", "RKKKKR", "RRRRRR", "RRWWRR", "RRRRRR", "..RR..", "..RR..");
const LETTER = d("WWWW", "WRRW", "WWWW");
// For the snow that's settled along the bottom of the window (components/Snowdrift.tsx).
const SHOVEL = d("n.....", ".n....", "..n...", "...n..", "..SSSS", "..sSSS");
const LUMP = d(".ww", "wwL");

// ---------- The jobs ----------

const JOBS: Job[] = [
  present({
    hello: ["Special delivery!", "One for you. Sign here.", "Fresh from the workshop!", "This one's got your name on it.", "Don't shake it. Fine, shake it.", "Guess what's inside. Go on."],
    done: ["Ta-da!", "Wrapped it myself.", "No returns.", "Batteries not included.", "Don't tell the big man.", "Told you it wasn't socks.", "Keep the receipt. Joking."],
  }, WRAPS, [STAR, HEART, CANE, GINGER, TEDDY, ROBOT, DUCK, BELL]),
  wipe({
    hello: ["Missed a spot.", "Hold still, page.", "Frost on the glass again.", "Somebody's been breathing on this.", "Can't see the pixels for the frost."],
    done: ["Spotless.", "You could eat off that.", "Shiny as a bauble.", "Good as new!", "I can see my hat in it.", "Clean as a sleigh bell."],
  }),
  sweep({
    hello: ["Who let the snow in?", "Snow. Indoors. Typical.", "Mind your feet!", "It's drifting under the door again.", "Right. Broom time."],
    done: ["Swept.", "That's the drift dealt with.", "Tidy as the workshop.", "Not a flake left. Don't check.", "Snow: nil. Elf: one."],
  }, PILE),
  {
    name: "snowman", ms: 4000,
    hello: ["Quick one before it melts.", "Just enough snow for this.", "Do you want to build a… never mind.", "Three snowballs and a dream."],
    done: ["He's called Kevin.", "Don't get attached.", "A masterpiece. Briefly.", "He's a good listener.", "Carrot's from the reindeer's lunch."],
    // Built from the bottom up; it melts.
    parts: () => [{ k: "snowman", x: 22, y: 0, w: 21, h: 36, kids: SNOWMAN.map((part, i): Part => ({ k: `sm${i}`, ...part, x: 0, y: [30, 21, 12, 0][i], a: [pop([0.83, 0.58, 0.33, 0.08][i])] })) }],
  },
  {
    // The drift's got deep: dug back towards the edge, a shovelful at a time over the shoulder.
    name: "shovel", ground: true, travel: { speed: 48, span: 200 },
    hello: ["That drift's up to my knees.", "Who ordered all this snow?", "Path needs digging out.", "Shovel's out. Stand back.", "Can't find my boots in this."],
    done: ["Path's clear. For now.", "My back's had better days.", "That's a proper path, that is.", "It'll only snow again. Still.", "Dug out. Cocoa's earned."],
    held: () => [
      { k: "held-shovel", ...SHOVEL, x: 20, y: 0, on: ["hello", "work", "done"], vars: { "--r": "-14deg", "--r2": "6deg" }, busy: swing(0.35) },
      ...[0, 1, 2].map((i) => ({ k: "shovel-lump", ...LUMP, x: 16, y: 18, on: ["work"] as const, vars: { "--dx": `${-22 - i * 8}px`, "--dy": `${-14 - i * 6}px` }, a: [drift(0, 1.05, i * 0.35)] })),
    ],
  },
  {
    // Three scoops off the drift, patted into a snowman; it melts when the elf goes.
    name: "snowbank", ground: true, ms: 4600,
    hello: ["Plenty of snow down here now.", "Enough for a snowman. A big one.", "This drift wants to be a snowman.", "Scoop, scoop, pat. Watch."],
    done: ["Made from the finest drift.", "He's called Drift. Obviously.", "Built to code.", "He's guarding the page now.", "Not bad for three scoops."],
    held: () => [{ k: "held-shovel", ...SHOVEL, x: 20, y: 0, on: ["hello", "done"] }],
    parts: () => [
      ...[0, 1, 2].map((i) => lob("lump", LUMP, 2, 0, 24, -20 - i * 4, 0.04 + i * 0.12, 0.4, 0)).map((p): Part => ({ ...p, a: [...p.a ?? [], gone(0.46)] })),
      { k: "snowman", x: 22, y: 0, w: 21, h: 36, kids: SNOWMAN.map((part, i): Part => ({ k: `sm${i}`, ...part, x: 0, y: [30, 21, 12, 0][i], a: [pop([0.88, 0.74, 0.6, 0.46][i])] })) },
      ...sparks(0.9, [[46, 30], [14, 34]]),
    ],
  },
  {
    name: "tree", ms: 4200,
    hello: ["Needs a tree, this page.", "Stand back. Decorating.", "One spruce, coming up.", "Real needles. Mind your socks."],
    done: ["Now it's Christmas.", "More tinsel next time.", "Star's on straight. Mostly.", "O Tannenbaum, and so forth.", "Presents go under it. Hint."],
    // It goes up, the baubles go on one at a time, and the star last.
    parts: () => [{
      k: "tree", x: 20, y: 0, w: 27, h: 33, kids: [
        { k: "tree-body", ...TREE, x: 0, y: 0, a: [rise(0, 0.4)] },
        ...BAUBLES.map(([col, row], i): Part => ({ k: "bauble", x: col * 3, y: 30 - row * 3, w: 3, h: 3, fill: INK[CREW[i]], a: [pop(0.46 + i * 0.08)] })),
        { k: "tree-star", ...SPARK, x: 9, y: 30, a: [pop(0.94)] },
      ],
    }],
  },
  throws("snowball", {
    hello: ["Psst. Down here.", "Incoming!", "Think fast!", "Heads up, cursor."],
    done: ["Bullseye!", "Wasn't me.", "Snowball fight? No? Fine.", "It slipped. Honest.", "Fifty points."],
  }, BALL, SPLAT),
  {
    name: "lights", ms: 4200,
    hello: ["These were untangled last year.", "Lights! Somebody hold the other end.", "One bulb goes, they all go."],
    done: ["And they all work. A miracle.", "Twinkly.", "Don't touch the third one.", "That's the electric bill sorted."],
    parts: () => [
      { k: "post", ...POST, x: 20, y: 0, a: [rise(0, 0.12)] }, { k: "post", ...POST, x: 86, y: 0, a: [rise(0.04, 0.12)] },
      { k: "wire", x: 20, y: 21, w: 69, h: 2, fill: INK.N, a: [reach(0.14, 0.12)] },
      ...CREW.slice(0, 5).map((c, i): Part => ({ k: "bulb", x: 29 + i * 12, y: 13, w: 3, h: 6, fill: INK[c], a: [pop(0.3 + i * 0.09), blink(0.8, 0.6, i * 0.12)] })),
    ],
  },
  {
    name: "star", ms: 4600, pose: "climb",
    hello: ["Somebody fetch the ladder. Oh. Me.", "Star goes at the top. Rules.", "I'm fine with heights. Fairly."],
    done: ["Straight? Straight enough.", "Top of the world!", "Nobody move the ladder next time.", "That'll guide a wise man or two."],
    parts: () => [
      { k: "pole", ...POLE, x: 18, y: 0, a: [rise(0, 0.15, 5)] },
      { k: "ladder", ...LADDER, x: -5, y: 0, a: [pop(0.12), gone(0.97)] },
      { k: "topstar", ...STAR, x: 12, y: 45, a: [pop(0.5)] },
      ...sparks(0.56, [[0, 56], [30, 50], [22, 66]]),
    ],
  },
  {
    name: "cocoa", ms: 3800, pose: "still",
    hello: ["Cocoa break. Union rules.", "Mind if I drink this here?", "Marshmallows: non-negotiable."],
    done: ["Aah.", "That's the stuff.", "Right. Back to it.", "Cocoa moustache? Be honest.", "Warm to my toes."],
    held: () => [{ k: "held-mug", ...MUG, x: 16, y: 9 }],
    parts: () => [
      { k: "marshmallow", x: 20, y: 18, w: 3, h: 3, fill: INK.W, vars: { "--dy": "-44px" }, a: [fall(0.1, 0.16), gone(0.27)] },
      ...floats("steam", [PUFF, PUFF, PUFF], 16, 20, 0.3, 1.5, 8),
    ],
  },
  {
    name: "wreath", ms: 3800,
    hello: ["This door's looking bare.", "Every door wants a wreath.", "Knock knock. Wreath."],
    done: ["Welcoming.", "Holly's real. Mind the prickles.", "Now it's a proper front door.", "Carollers will find you now."],
    parts: () => [
      { k: "door", ...DOOR, x: 24, y: 0, a: [rise(0, 0.25, 9)] },
      { k: "wreath", ...WREATH, x: 27, y: 15, a: [pop(0.45)] },
      ...sparks(0.6, [[12, 26], [44, 22], [28, 34]]),
    ],
  },
  {
    name: "skate", ms: 4400, pose: "skate",
    hello: ["Ooh. Is that ice?", "Watch this. No, really, watch.", "The pond's frozen. Sort of."],
    done: ["And the crowd goes mild.", "Ten from the reindeer judge.", "Triple axel. You blinked.", "Didn't fall. Write that down."],
    parts: () => [{ k: "ice", x: -16, y: 0, w: 124, h: 3, fill: INK.M, a: [reach(0, 0.12, 8)] }, ...sparks(0.45, [[92, 8]])],
  },
  {
    name: "sled", travel: { speed: 170, span: 260 },
    hello: ["Sled's waxed. Stand clear.", "Downhill from here!", "No brakes on this model."],
    done: ["Wheee. Ahem. Very professional.", "Again? No? Later, then.", "Personal best.", "Dasher's got nothing on me."],
    held: () => [{ k: "held-sled", ...SLED, x: -3, y: 0, on: ["work", "done"] }, { k: "spray", ...PUFF, x: -12, y: 0, on: ["work"], busy: blink(0, 0.2) }],
  },
  {
    name: "carol", ms: 4200, pose: "sway",
    hello: ["Ahem. Mi mi mi.", "One carol. You can't stop me.", "Requests? Too late."],
    done: ["Thank you. I'm here all season.", "Figgy pudding now, please.", "The high note was on purpose.", "Encore? No? Fair."],
    held: () => [{ k: "held-book", ...BOOK, x: 17, y: 9, on: ["hello", "work"] }],
    parts: () => notes(16, 30),
  },
  {
    name: "bell", ms: 3400, pose: "still",
    hello: ["Hear ye! Hear me, anyway.", "Bell practice. Sorry.", "One ring and I'm gone."],
    done: ["An angel got its wings. Probably.", "Ding. Dong. Done.", "Merrily on high, that.", "My ears are ringing. Worth it."],
    held: () => [{ k: "held-bell", ...BELL, x: 18, y: 8, busy: swing(0.3) }],
    parts: () => [{ k: "ring", ...RING, x: 26, y: 10, a: [twinkle(0.05, 0.4)] }, { k: "ring", ...RING, x: 33, y: 10, a: [twinkle(0.05, 0.4, 0.2)] }, { k: "note", ...NOTE, x: 30, y: 30, vars: { "--dx": "16px", "--dy": "-30px" }, a: [twinkle(0.3, 0.6)] }],
  },
  {
    name: "candy", ms: 3800,
    hello: ["Planted these in July.", "Candy cane season. Stand back.", "They grow fast in the cold."],
    done: ["Minty.", "Don't lick the middle one.", "Stripes came out straight this year.", "One each. I counted."],
    parts: () => [...[0, 1, 2].map((i): Part => ({ k: "cane", ...STRIPED, x: 20 + i * 18, y: 0, a: [rise(i * 0.24, 0.22, 7)] })), ...sparks(0.78, [[14, 24], [50, 28], [72, 20]])],
  },
  {
    name: "stockings", ms: 4200,
    hello: ["Hung with care, these.", "One's got a hole. Not yours.", "Chimney's that way, is it?"],
    done: ["Something in each. Don't peek.", "With care, as promised.", "Tangerine at the bottom. Tradition.", "All full. Even the holey one."],
    parts: () => [
      { k: "post", ...POST, x: 20, y: 0, a: [rise(0, 0.12)] }, { k: "post", ...POST, x: 74, y: 0, a: [rise(0.04, 0.12)] },
      { k: "wire", x: 20, y: 21, w: 57, h: 2, fill: INK.N, a: [reach(0.14, 0.1)] },
      ...[STOCKING, dyed(STOCKING, "R", "G"), dyed(STOCKING, "R", "B")].map((sock, i): Part => ({ k: "stocking", ...sock, x: 27 + i * 16, y: 6, a: [pop(0.26 + i * 0.12)] })),
      ...[0, 1, 2].map((i): Part => ({ k: "treat", x: 30 + i * 16, y: 21, w: 3, h: 3, fill: INK.Y, a: [twinkle(0.66 + i * 0.1, 0.9)] })),
    ],
  },
  {
    name: "gingerbread", ms: 4400,
    hello: ["Building regs don't cover biscuit.", "House-warming. Bring icing.", "Walls first. Then I eat the spares."],
    done: ["Do not eat the roof.", "Structurally delicious.", "No witches. I checked.", "Gumdrops are load-bearing."],
    parts: () => [
      { k: "walls", ...WALLS, x: 22, y: 0, a: [rise(0, 0.3, 3)] },
      { k: "roof", ...ROOF, x: 19, y: 9, vars: { "--dy": "-34px" }, a: [fall(0.36, 0.12)] },
      ...[[25, 12, "R"], [34, 12, "G"], [40, 9, "P"]].map(([x, y, c], i): Part => ({ k: "gumdrop", x: x as number, y: y as number, w: 3, h: 3, fill: INK[c], a: [pop(0.58 + i * 0.1)] })),
      ...sparks(0.88, [[12, 22], [48, 26]]),
    ],
  },
  {
    name: "reindeer", ms: 4200, pose: "still",
    hello: ["Somebody wants a carrot.", "He followed me in. Sorry.", "Don't mention the nose."],
    done: ["Good boy. Back to the sleigh.", "He likes you.", "That's his whole lunch break.", "Nose is at full brightness."],
    parts: () => [
      { k: "reindeer", ...RUDOLPH, x: 24, y: 0, a: [rise(0.05, 0.25, 7)] },
      { k: "nose", x: 33, y: 3, w: 6, h: 3, fill: "#ff8a7a", a: [twinkle(0.34, 0.5)] },
      { k: "carrot", ...CARROT, x: 14, y: 12, vars: { "--dx": "16px", "--dy": "6px" }, a: [pop(0.45), fly(0.48, 0.12), gone(0.62)] },
      { k: "heart", ...SMALL_HEART, x: 50, y: 24, a: [twinkle(0.66, 0.9)] },
    ],
  },
  list("list", {
    hello: ["Just checking the list.", "Let's see. Naughty, nice…", "Paperwork. Even at the Pole."],
    done: ["Nice. Nice. Very nice.", "You're on the good page.", "Checked it twice.", "All ticks. Well done, you."],
  }, "tick"),
  {
    name: "snowflake", ms: 4200,
    hello: ["Paper, scissors, patience.", "No two alike. Watch.", "Snip snip."],
    done: ["One of a kind.", "Off it goes.", "Made eleven of those today.", "Handmade. Elf-made."],
    held: () => [{ k: "held-snips", ...SNIPS, x: 17, y: 9, on: ["hello", "work"], busy: swing(0.2) }],
    parts: () => [{ k: "flake-up", x: 22, y: 12, w: 15, h: 15, vars: { "--dy": "-130px" }, a: [fly(0.62, 0.36, "ease-in"), gone(0.98)], kids: [{ k: "flake", ...FLAKE, x: 0, y: 0, a: [grow(0.12, 0.3)] }] }],
  },
  juggle({
    hello: ["I learnt this on my break.", "Three baubles. No net.", "Don't try this near the tree."],
    done: ["Didn't drop one. This time.", "Thank you, thank you.", "Four next year.", "The secret is not looking."],
  }, [BAUBLE, dyed(dyed(BAUBLE, "R", "G"), "r", "g"), dyed(dyed(BAUBLE, "R", "B"), "r", "b")]),
  {
    name: "fire", ms: 4200, pose: "still",
    hello: ["Chilly in here. One moment.", "Chestnuts, anyone?", "Bit of a fire. A safe one."],
    done: ["Toasty.", "Fingers thawed.", "It puts itself out. Elf magic.", "Smells like winter now."],
    parts: () => [
      { k: "logs", ...LOGS, x: 24, y: 0, a: [pop(0.05)] },
      { k: "flame", ...FLAMES[0], x: 27, y: 6, a: [turn(0.2, 0.3)] }, { k: "flame", ...FLAMES[1], x: 27, y: 6, a: [turn(0.2, 0.3, true)] },
      ...floats("ember", [d("O"), d("Y"), d("O")], 30, 18, 0.3, 1.4, 10),
    ],
  },
  {
    name: "train", ms: 4200,
    hello: ["Quality control. Stand back.", "Wound it up this morning.", "All aboard! It's very small."],
    done: ["Runs on time. Unlike the sleigh.", "Passed inspection.", "Next stop: under a tree.", "Choo. And, if you like, choo."],
    parts: () => [{
      k: "train-go", x: 18, y: 0, w: 27, h: 12, vars: { "--dx": "150px" }, a: [pop(0.08), fly(0.26, 0.6), gone(0.9)],
      kids: [{ k: "train", ...TRAIN, x: 0, y: 0 }, { k: "puff", ...d("L"), x: 18, y: 12, vars: { "--dx": "-14px", "--dy": "-16px" }, a: [drift2()] }],
    }],
  },
  {
    name: "jig", ms: 4000, pose: "dance",
    hello: ["Workshop jig. Can't help it.", "This is my song!", "Mind the toes."],
    done: ["Still got it.", "Bells on my shoes help.", "And rest.", "The reindeer taught me that one."],
    parts: () => [...notes(14, 32), ...sparks(0.2, [[-34, 2], [28, 2]])],
  },
  {
    name: "toy", ms: 4400,
    hello: ["One more for the sleigh.", "Bench out. Hammer out.", "Rush order. Won't be a tick."],
    done: ["Quality checked. By me.", "Off to the sleigh with it.", "Four thousand to go.", "That's craftsmanship, that is."],
    held: () => [{ k: "held-hammer", ...HAMMER, x: 16, y: 10, on: ["work"], busy: swing(0.25) }],
    parts: (v) => [
      { k: "bench", ...BENCH, x: 22, y: 0, a: [pop(0)] },
      { k: "toy", ...pick([TEDDY, ROBOT, DUCK], v.a), x: 28, y: 9, a: [rise(0.2, 0.5, 5)] },
      ...sparks(0.74, [[16, 26], [50, 22], [34, 32]]),
    ],
  },
  nap({
    hello: ["Five minutes. Don't tell Santa.", "Long night. Just resting my hat.", "Wake me if anyone jingles."],
    done: ["I was checking the floor.", "As you were.", "Was I snoring? Carolling, I think.", "Refreshed. Ish."],
  }, SACK),
  {
    name: "sack", ms: 4000,
    hello: ["Sack's too heavy. Lightening it.", "Stock check!", "What's in here, then?"],
    done: ["All accounted for.", "Now to get them back in.", "That's this street done.", "Nobody saw that."],
    parts: () => [
      { k: "sack", ...SACK, x: 20, y: 0, a: [pop(0)] },
      lob("toy", BALL, 28, 15, 24, -34, 0.2, 0.8, 15), lob("toy", SPARK, 28, 15, 44, -44, 0.4, 0.8, 15), lob("toy", SMALL_HEART, 28, 15, 64, -50, 0.6, 0.8, 15),
    ],
  },
  {
    name: "cookie", ms: 3600,
    hello: ["Left out for Santa? He won't mind.", "Is this one spare?", "Quality control. Biscuit division."],
    done: ["Crumbs? What crumbs?", "Needs milk.", "Tell him the reindeer did it.", "Eight out of ten. More testing needed."],
    parts: () => [
      ...COOKIES.map((cookie, i): Part => ({ k: "cookie", ...cookie, x: 19, y: 10, a: [pop(0.05 + i * 0.3), gone(i === 2 ? 0.92 : 0.35 + i * 0.3)] })),
      { k: "crumb", x: 24, y: 6, w: 3, h: 3, fill: INK.T, vars: { "--dy": "10px" }, a: [twinkle(0.4, 0.5)] },
    ],
  },
  {
    name: "lantern", ms: 4000,
    hello: ["Dark in this corner.", "A light for the sleigh to steer by.", "Mind the post."],
    done: ["Cosy.", "He'll see that from the roof.", "Burns till morning.", "Light's on. Somebody's home."],
    parts: () => [
      { k: "lamp", ...LAMP, x: 22, y: 0, a: [rise(0, 0.25, 10)] },
      // Its light: a wide box across a tall one, so it's rounder than a square and brighter in the middle.
      { k: "glow", x: 20, y: 11, w: 27, h: 15, fill: INK.Y, a: [pulse(0.6)] },
      { k: "glow", x: 26, y: 5, w: 15, h: 27, fill: INK.Y, a: [pulse(0.6)] },
      { k: "lantern", ...LANTERN, x: 28, y: 12, a: [pop(0.45)] },
    ],
  },
  {
    name: "catch", ms: 3600, pose: "jump",
    hello: ["That one's mine.", "Tongue out. Wait for it.", "Biggest flake of the day, coming in."],
    done: ["Got it!", "Tastes like sky.", "Cold. Worth it.", "That's lunch."],
    parts: () => [{ k: "flake", ...FLAKE, x: -7, y: 36, vars: { "--dy": "-170px" }, a: [fall(0.08, 0.47, "linear"), gone(0.6)] }, ...sparks(0.6, [[-18, 40], [12, 44], [-2, 54]])],
  },
  {
    name: "letter", ms: 3800,
    hello: ["Yours fell behind the sofa.", "Last post for the Pole!", "No stamp. I'll allow it."],
    done: ["He reads every one.", "Posted. Fingers crossed.", "Straight to the top of the pile.", "Good handwriting, by the way."],
    parts: () => [
      { k: "postbox", ...POSTBOX, x: 28, y: 0, a: [rise(0, 0.2, 8)] },
      { k: "letter", ...LETTER, x: 14, y: 14, vars: { "--dx": "17px" }, a: [pop(0.36), fly(0.4, 0.15), gone(0.56)] },
      ...sparks(0.62, [[20, 28], [50, 24], [36, 36]]),
    ],
  },
];

// A puff of smoke that keeps coming while the train runs.
function drift2(): string { return "v-drift .5s linear calc(var(--work) * 0.26) infinite both"; }

// (The snowball fight in Winter's drift has two of them: components/SnowballFight.tsx.)
export const ELF: Look = { name: "elf", frames: [[...BODY, "..LL.LL..", ".FF...FF."], [...BODY, "...L.L...", "..FF.FF.."]], paint: ELF_PAINT };
// When something happens in the camp.
const ON: Cast["on"] = {
  start: { jobs: ["sled", "sack", "letter"], hello: ["Off you go! I'll mind the workshop.", "Sleigh's loaded. Go, go, go!", "Got the list? Good luck out there!"] },
  done: { jobs: ["toy", "sack", "star", "jig"], hello: ["Wrapped that one up for you!", "Another one for the nice list!", "Done and dusted, bow on top."] },
  failed: { jobs: ["cocoa", "fire"], hello: ["Rough one. Have some cocoa.", "Even Santa misses a chimney.", "Warm your hands, then try again."] },
  merged: { jobs: ["bell", "jig", "carol"], hello: ["Merged! Ring the bells!", "It's in! Hats off!", "Into the sack it goes!"] },
};
// When you click one.
const POKES = ["Hey, that tickles!", "Careful, I'm on the clock!", "Psst, I've seen the list.", "Jingle jingle!", "Elf business, move along."];

export const ELVES: Cast = { id: "elves", event: "camp:elf", looks: [ELF], greetings: GREETINGS, jobs: JOBS, on: ON, pokes: POKES };

