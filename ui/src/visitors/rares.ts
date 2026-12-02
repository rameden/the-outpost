// The rare visitors: one for each decoration, who comes only when you've caught three of its
// hidden finds (finds/finds.ts). Krampus in Winter, a black cat at Halloween, Father Time at New
// Year, a golden hare in Spring, an old owl in Autumn, and the arcade's champion. Each is a small
// cast of its own, one figure with a handful of jobs, and never drops by unasked: Visitors.tsx
// brings it on its cast's event, with `called`.
// (What a job is made of is in visit.ts; the moves and the shared jobs are in moves.ts.)

import { INK, NOTE, RING, STAR, d, drift, dyed, fall, floats, grow, lob, nap, number, pop, rise, sparks, swing, twinkle, upright } from "./moves.ts";
import type { Cast, Look, Part } from "./visit.ts";

const legs = (body: readonly string[], a: readonly [string, string], b: readonly [string, string]): Look["frames"] => [[...body, ...a], [...body, ...b]];

// ---------- Winter: Krampus ----------
// Shaggy and dark, with pale horns, yellow eyes, a long red tongue and a chain for a belt.
const KRAMPUS: Look = {
  name: "krampus",
  frames: legs([
    "H.......H",
    ".H.FFF.H.",
    "..FFFFF..",
    ".FYFFFYF.",
    ".FFFFFFF.",
    "..FRRRF..",
    "FFFFRFFFF",
    ".FFFRFFF.",
    ".FCCCCCF.",
  ], ["..FF.FF..", ".HH...HH."], ["...F.F...", "..HH.HH.."]),
  paint: { H: "#d9c9a3", F: "#4a3428", Y: "#ffd84a", R: "#d8382e", C: "#8e96a6" },
};
const BIRCH = d("n.n.n", "n.n.n", ".nnn.", "..n..", "..n..", "..n..");
const CHAIN = d("SS.", "S.S", ".SS", "SS.", "S.S", ".SS");
const COAL = d(".KK.", "KKKK", "KKK.");
const BELL = d("..Y..", ".YYY.", ".YYY.", "YYYYY", "..y..");

const WINTER: Cast = {
  id: "krampus", event: "camp:rare-winter", looks: [KRAMPUS],
  greetings: ["Someone caught three. Hello.", "Krampus. Charmed, I'm sure.", "You rang? No, you caught.", "Been good this year?", "Three snowflakes? Fair's fair.", "Don't mind the horns."],
  jobs: [
    {
      name: "switches", ms: 3600, pose: "still",
      hello: ["Birch switches. For the floor.", "A light dusting. Of the floor.", "Mind your ankles."],
      done: ["Spotless. Fear works.", "Not a crumb dared stay.", "The floor's been very good.", "Tidy. Terrifyingly tidy."],
      held: () => [{ k: "held-birch", ...BIRCH, x: 18, y: 6, busy: swing(0.25) }],
    },
    {
      name: "chains", ms: 3400, pose: "still",
      hello: ["Chains. Bit of rattling.", "Traditional, this.", "Cover your ears. Or don't."],
      done: ["Rattled. Thoroughly.", "That's the spooky bit done.", "My favourite noise.", "Nobody fainted. Pity."],
      held: () => [{ k: "held-chain", ...CHAIN, x: 18, y: 4, busy: swing(0.2) }],
      parts: () => [{ k: "ring", ...RING, x: 28, y: 14, a: [twinkle(0.05, 0.4)] }, { k: "ring", ...RING, x: 34, y: 10, a: [twinkle(0.05, 0.4, 0.2)] }],
    },
    {
      name: "coal", ms: 3800,
      hello: ["Coal. For the naughty bugs.", "One lump or three?", "Stocking-filler, this."],
      done: ["That'll learn them.", "A little pile of consequences.", "Keeps you warm, at least.", "Coal's underrated."],
      parts: () => [0, 1, 2].map((i): Part => ({ k: "coal", ...COAL, x: 20 + i * 14, y: 0, a: [fall(0.1 + i * 0.2, 0.15)], vars: { "--dy": "-60px" } })),
    },
    {
      name: "bells", ms: 3400, pose: "hop",
      hello: ["Bells on my belt. Watch.", "A dance. Don't laugh.", "Krampus can boogie."],
      done: ["Jingle. Menacingly.", "Told you I could dance.", "That was a good stomp.", "Hooves are made for it."],
      held: () => [{ k: "held-bell", ...BELL, x: 18, y: 8, busy: swing(0.2) }],
    },
    {
      name: "check", ms: 3800,
      hello: ["Checking who's been good.", "Let's see the ledger.", "Name, name, name… you."],
      done: ["You're fine. This time.", "Nice list. Barely.", "I'll be watching. Kindly.", "A good year, all told."],
      parts: () => [upright(20, 8, 24, 30, [{ k: "scroll", ...d("nWWWWWn", ".WAAAW.", ".WWWWW.", ".WRRRW.", ".WWWWW.", ".WAAAW.", "nWWWWWn"), x: 0, y: 0, a: [rise(0, 0.25, 7)] }]), ...sparks(0.8, [[48, 30], [14, 34]])],
    },
  ],
  pokes: ["Careful. I bite. Politely.", "Hands off the fur.", "Was that naughty? Hmm.", "Grr. There. Happy?"],
};

// ---------- Halloween: a black cat ----------
// Black, with a lighter rim so it shows on a dark page, green eyes and a collar with a bell.
const CAT: Look = {
  name: "cat",
  frames: legs([
    "k.....k..",
    "Kk...kK..",
    "KKKKKKk..",
    "KGKKKGk..",
    "KKKPKKk.k",
    ".KKKKk..K",
    "..RRYR..k",
    ".KKKKKkK.",
    ".KKKKKk..",
  ], ["..K..k...", ".KK..kk.."], ["...K.k...", "..KK.kk.."]),
  paint: { K: "#1d1a24", k: "#5b5470", G: "#8fce5a", P: "#e0409a", R: "#d8382e", Y: "#ffd84a" },
};
const MOUSE = d("..A.", "AAAA", "AAA.");
const CUP = d("WWW.", "WWWW", "WWW.");
const BOX = d("TTTTTTTTTT", "TnnnnnnnnT", "TnnnnnnnnT", "TnnnnnnnnT", "TTTTTTTTTT");
const YARN = d(".PP.", "PPPP", "PPPP", ".PP.");

const HALLOWEEN: Cast = {
  id: "cat", event: "camp:rare-halloween", looks: [CAT],
  greetings: ["Meow. That's hello.", "You found the odd bat. Fine.", "I go where I please.", "Thirteen lives. Don't ask.", "Purr. Purr. Purr.", "I was here first."],
  jobs: [
    {
      name: "knock", ms: 3200,
      hello: ["What's this on the desk?", "Oh, a cup. Watch this.", "Gravity check."],
      done: ["Gravity still works.", "It was in my way.", "I regret nothing.", "Oops. Not oops."],
      parts: (v) => [lob("knocked", CUP, 18, 22, v.dx, -30, 0.3, 0.7, 22)],
    },
    {
      ...nap({
        hello: ["Nap time. Again.", "Sunbeam's over here.", "Do not disturb."],
        done: ["Best nap of the hour.", "I'm up. Just about.", "Stretch. Yawn. Ready.", "Dreamt of mice."],
      }, d("PPPPPPP", "PVPVPVP")),
    },
    {
      name: "chase", travel: { speed: 140, span: 240 },
      hello: ["Is that a mouse?", "Something moved.", "Hunting. Shh."],
      done: ["It got away. On purpose.", "I let it go. Kindness.", "Fast little thing.", "Next time, mouse."],
      held: () => [{ k: "held-mouse", ...MOUSE, x: 40, y: 0, on: ["work"] }],
    },
    {
      name: "box", ms: 4000, pose: "still",
      hello: ["A box! For me?", "If it fits, I sit.", "My box now."],
      done: ["Perfect fit.", "Better than any bed.", "The box was the gift.", "Ten out of ten box."],
      parts: () => [{ k: "cat-box", ...BOX, x: -15, y: 0, a: [pop(0.05)] }],
    },
    {
      name: "yarn", ms: 3600, pose: "hop",
      hello: ["Yarn. My weakness.", "Just one bat at it.", "Don't watch. It's private."],
      done: ["Yarn: defeated.", "That ball had it coming.", "A tangle. My work.", "Hunter of string."],
      parts: () => [{ k: "yarn", ...YARN, x: 22, y: 0, a: [swing(0.3)] }],
    },
  ],
  pokes: ["Hiss! Kidding. Mostly.", "No belly rubs.", "Scratch behind the ears.", "Mrrp?"],
};

// ---------- New Year: Father Time ----------
// White hair and a long white beard, in a grey-blue robe, with an hourglass.
const TIME: Look = {
  name: "time",
  frames: legs([
    "..WWWWW..",
    ".WSSSSSW.",
    ".WSKSKSW.",
    ".WSSnSSW.",
    "..WWWWW..",
    "BBWWWWWBB",
    "BBBWWWBBB",
    ".BBBWBBB.",
    ".BBBBBBB.",
  ], ["..BB.BB..", ".NN...NN."], ["...B.B...", "..NN.NN.."]),
  paint: { W: "#f3f5f8", S: "#f2c9a0", K: "#14181f", n: "#c9906a", B: "#6a7aa8", N: "#7a4a22" },
};
const GLASS = d("NNNNN", ".YYY.", "..Y..", ".Y.Y.", "YYYYY", "NNNNN");
const CLOCK = d(".WWWWW.", "WWWKWWW", "WWWKWWW", "WWWKKWW", "WWWWWWW", ".WWWWW.");
const PAGE = d("RRRR", "WWWW", "WAAW", "WWWW");

const NEWYEAR: Cast = {
  id: "time", event: "camp:rare-newyear", looks: [TIME],
  greetings: ["Father Time. Right on time.", "Another year? Already?", "Three gold pieces. Well done.", "Tick tock. Hello.", "I'm older than I look.", "Mind the beard."],
  jobs: [
    {
      name: "hourglass", ms: 3800, pose: "still",
      hello: ["Turn of the year. Watch.", "Over she goes.", "Fresh sand, fresh year."],
      done: ["There. A new year's sand.", "Running again. As ever.", "Time flies. I don't.", "That's the new year in."],
      held: () => [{ k: "held-glass", ...GLASS, x: 18, y: 8, busy: swing(0.6) }],
    },
    {
      name: "wind", ms: 4000,
      hello: ["Clocks need winding.", "Mustn't let it stop.", "A turn or two."],
      done: ["Wound. Good for a year.", "Ticking nicely.", "Right on the dot.", "Keep good time, now."],
      parts: () => [{ k: "clock", ...CLOCK, x: 22, y: 6, a: [grow(0)] }, { k: "note", ...NOTE, x: 30, y: 30, vars: { "--dx": "14px", "--dy": "-26px" }, a: [drift(0.3, 1.2)] }],
    },
    {
      name: "calendar", ms: 3600,
      hello: ["Last page of the year.", "Off it comes.", "A clean page for you."],
      done: ["Out with the old.", "Page turned.", "Write something good on it.", "Fresh as a new year."],
      parts: () => [0, 1, 2].map((i): Part => ({ k: "page", ...PAGE, x: 22 + i * 12, y: 0, vars: { "--dx": `${-8 - i * 6}px`, "--dy": "-34px" }, a: [fall(0.15 + i * 0.22, 0.2)] })),
    },
    {
      name: "countdown", ms: 4200,
      hello: ["Count with me.", "From three, then.", "Ready? Here goes."],
      done: ["Happy New Year!", "And we're through.", "Another one, safely in.", "Cheers to the next."],
      parts: () => [number("3", 22, 30, 0.05), number("2", 36, 30, 0.35), number("1", 50, 30, 0.65), ...sparks(0.9, [[30, 50], [56, 46]])],
    },
    {
      name: "doze", ms: 3800, pose: "sway",
      hello: ["Long year. Bit tired.", "Five minutes. Truly.", "Wake me at midnight."],
      done: ["Was I asleep? No.", "Still midnight? Good.", "Resting my eyes. Only.", "A wise old nod."],
      parts: () => [0, 1].map((i): Part => upright(-24 + i * 6, 34, 12, 12, [{ k: "zed", ...d("MMMM", "..M.", ".M..", "MMMM"), x: 0, y: 0, vars: { "--dx": `${8 + i * 6}px`, "--dy": "-24px" }, a: [drift(0.1, 1.6, i * 0.8)] }])),
    },
  ],
  pokes: ["Time waits for no one.", "Patience, youngster.", "I've all the time in…", "Easy on an old man."],
};

// ---------- Spring: a golden hare ----------
// Long ears with pink insides, a gold coat and a white tail.
const HARE: Look = {
  name: "hare",
  frames: legs([
    "..Y..Y...",
    "..YP.YP..",
    "..YP.YP..",
    "..YYYYY..",
    ".YKYYYKY.",
    ".YYYPYYY.",
    "..YWWWY..",
    ".YYWWWYYW",
    ".YYYYYYWW",
  ], ["..yy.yy..", ".yy...yy."], ["...y.y...", "..yy.yy.."]),
  paint: { Y: "#e2b23a", y: "#b8861b", P: "#f2a2c0", K: "#14181f", W: "#f3f5f8" },
};
const CLOVER = d(".G.G.", "GGGGG", ".GGG.", "GGGGG", ".G.G.", "..g..", "..g..");
const BLOSSOM = d(".P.", "PYP", ".P.");

const SPRING: Cast = {
  id: "hare", event: "camp:rare-spring", looks: [HARE],
  greetings: ["Three pink petals! Hello!", "The golden hare. Rare, me.", "Mad as March. Hello.", "Spring's here. So am I.", "Quick, before I bolt.", "Ears up. Listening."],
  jobs: [
    {
      name: "box", ms: 3600, pose: "dance",
      hello: ["Put 'em up!", "A spot of boxing.", "Hares box. Fact."],
      done: ["Undefeated.", "Float like a petal.", "That's a knockout spring.", "Gloves off. Done."],
      parts: () => sparks(0.4, [[22, 30], [34, 18]]),
    },
    {
      name: "leap", ms: 3000, pose: "jump",
      hello: ["Watch this leap.", "Higher than the bees.", "One big hop."],
      done: ["Personal best!", "Saw the whole garden.", "Landed it.", "Spring in my step."],
      parts: () => sparks(0.5, [[0, 50], [20, 60], [-14, 44]]),
    },
    {
      name: "clover", ms: 4000,
      hello: ["Four leaves somewhere…", "Luck's in the grass.", "Let me look."],
      done: ["Four leaves! For you.", "Luck, freshly picked.", "Keep that one safe.", "Lucky week ahead."],
      parts: () => [{ k: "clover", ...CLOVER, x: 22, y: 0, a: [rise(0, 0.3, 7)] }, ...sparks(0.6, [[40, 22], [16, 26]])],
    },
    {
      name: "blossom", ms: 4000, pose: "still",
      hello: ["Blossom, coming up.", "A little spring in here.", "Bud, bud, bloom."],
      done: ["Pretty, isn't it?", "In full bloom.", "That smells of April.", "Flowers for everyone."],
      parts: () => [0, 1, 2].map((i): Part => ({ k: "blossom", ...BLOSSOM, x: 20 + i * 14, y: 4 + (i % 2) * 8, a: [grow(0.15 + i * 0.2)] })),
    },
    {
      name: "moon", ms: 3800, pose: "still",
      hello: ["A hare in the moon. Me.", "Moon-gazing. Hush.", "Big moon tonight."],
      done: ["Saw my cousin up there.", "The moon waved back.", "Silver and gold. Lovely.", "Wish made."],
      parts: () => [{ k: "moon", ...d(".WW.", "WWW.", "WWW.", ".WW."), x: 30, y: 60, a: [grow(0.05)] }, ...sparks(0.4, [[50, 66], [18, 72]])],
    },
  ],
  pokes: ["My ears! Careful.", "Boing!", "I'm quicker than you.", "Thump thump."],
};

// ---------- Autumn: an old owl ----------
// Ear tufts, round white eyes, an orange beak, and a speckled chest.
const OWL: Look = {
  name: "owl",
  frames: legs([
    ".N.....N.",
    ".NNNNNNN.",
    "NWWNNNWWN",
    "NWKWNWKWN",
    "NWWNONWWN",
    ".NNnnnNN.",
    "NNnTnTnNN",
    ".NnnnnnN.",
    "..NNNNN..",
  ], ["..O..O...", ".OO..OO.."], ["...O..O..", "..OO..OO."]),
  paint: { N: "#7a4a22", n: "#c9a06a", W: "#f3f5f8", K: "#14181f", O: "#f08a1c", T: "#7a4a22" },
};
const BOOK = d("NNNN", "WWWW", "NNNN");
const ACORN = d(".k.", "kkk", "TTT", ".T.");
const LEAF = d("..O", ".OO", "OO.", "O..");

const AUTUMN: Cast = {
  id: "owl", event: "camp:rare-autumn", looks: [OWL],
  greetings: ["Hoo. Three gold leaves.", "Who? Me. The owl.", "Evening. Wise, as ever.", "I saw you catch them.", "Twit. Twoo. Hello.", "Awake at last."],
  jobs: [
    {
      name: "hoot", ms: 3400, pose: "still",
      hello: ["A hoot or two.", "Ahem. Hoo.", "Owl practice."],
      done: ["Hoo hoo. Done.", "Heard in three valleys.", "A wise hoot.", "Lovely acoustics here."],
      parts: () => floats("note", [NOTE, dyed(NOTE, "Y", "O"), dyed(NOTE, "Y", "n")], 16, 30, 0.1),
    },
    {
      name: "read", ms: 4200, pose: "still",
      hello: ["A little light reading.", "Chapter twelve, I think.", "Quiet, please. Library."],
      done: ["Learned something new.", "A page-turner, that.", "Wiser by a chapter.", "Bookmark. Back later."],
      held: () => [{ k: "held-book", ...BOOK, x: 17, y: 9, on: ["hello", "work"] }],
    },
    {
      name: "acorns", ms: 3800,
      hello: ["Acorns for the winter.", "Not mine. The squirrel's.", "Stacking these neatly."],
      done: ["One, two, three. Stored.", "The squirrel owes me.", "A tidy store.", "Winter's sorted."],
      parts: () => [0, 1, 2].map((i): Part => ({ k: "acorn", ...ACORN, x: 22 + i * 10, y: 0, a: [pop(0.15 + i * 0.22)] })),
    },
    {
      name: "spin", ms: 3200, pose: "sway",
      hello: ["Head all the way round.", "Watch my neck.", "Party trick."],
      done: ["Saw behind me.", "Still dizzy.", "Owls do that. Normal.", "Back to front. Sorted."],
      parts: () => sparks(0.5, [[0, 40], [18, 44]]),
    },
    {
      name: "leaves", ms: 4000,
      hello: ["Leaves. Let them fall.", "Gold ones. Like yours.", "A shake of the branch."],
      done: ["Golden. As it should be.", "Autumn's done its bit.", "Crunchy underfoot.", "Leaf me be now."],
      parts: () => [0, 1, 2, 3].map((i): Part => ({ k: "leaf", ...dyed(LEAF, "O", i % 2 ? "Y" : "O"), x: 14 + i * 12, y: 0, vars: { "--dy": "-80px" }, a: [fall(0.1 + i * 0.18, 0.25, "ease-out")] })),
    },
  ],
  pokes: ["Hoo touched me?", "Ruffled my feathers.", "Not the feathers.", "Twit!"],
};

// ---------- Retro Arcade: the champion ----------
// A gold crown on a silver helm, a neon tabard.
const CHAMP: Look = {
  name: "champ",
  frames: legs([
    "..Y.Y.Y..",
    "..YYYYY..",
    "..SSSSS..",
    ".SKKSKKS.",
    ".SSSSSSS.",
    "YYPPPPPYY",
    "SPPPYPPPS",
    ".PPPYPPP.",
    ".PPPPPPP.",
  ], ["..SS.SS..", ".AA...AA."], ["...S.S...", "..AA.AA.."]),
  paint: { Y: "#ffd84a", S: "#c9ced8", K: "#14181f", P: "#e0409a", A: "#8a8f99" },
};
const COIN = d(".YY.", "YyyY", "YyyY", ".YY.");
const HEART = d("P.P", "PPP", ".P.");

const ARCADE: Cast = {
  id: "champ", event: "camp:rare-arcade", looks: [CHAMP],
  greetings: ["Three coins! Player two?", "The champ has arrived.", "High score holder. Hi.", "Ready? Fight! Kidding.", "Insert greeting here.", "Bonus round unlocked."],
  jobs: [
    {
      name: "score", ms: 4200,
      hello: ["New high score. Watch.", "Top of the table.", "Counting it up."],
      done: ["Beat that.", "Initials: yours.", "All-time best.", "The board's lit up."],
      parts: () => [number("99999", 18, 34, 0.05, 0.1), ...sparks(0.75, [[16, 54], [74, 52]])],
    },
    {
      name: "oneup", ms: 3600, pose: "hop",
      hello: ["Extra life, coming up.", "One more go.", "Lives: plenty."],
      done: ["1-UP!", "Can't lose now.", "A spare life, on me.", "Game on."],
      parts: () => floats("heart", [HEART, HEART, HEART], 16, 30, 0.1),
    },
    {
      name: "flip", ms: 3000,
      hello: ["Heads or tails?", "Coin toss. Call it.", "Up she goes."],
      done: ["Heads. You win.", "Tails. Best of three?", "Keep the change.", "Lucky coin, that."],
      parts: (v) => [lob("coin", COIN, 16, 22, Math.round(v.dx / 2), v.dy, 0.1, 0.9)],
    },
    {
      name: "victory", ms: 3600, pose: "dance",
      hello: ["Victory dance!", "Stage clear!", "Cue the music."],
      done: ["Flawless.", "Perfect round.", "Credits roll.", "Thank you for playing!"],
      parts: () => [{ k: "star", ...STAR, x: 2, y: 44, a: [twinkle(0.05, 0.4)] }, ...sparks(0.2, [[22, 36], [-18, 30]])],
    },
    {
      name: "save", ms: 3400, pose: "still",
      hello: ["Saving your progress.", "Don't turn it off.", "Writing to the card."],
      done: ["Saved. Slot one.", "Progress kept.", "Safe to continue.", "Checkpoint reached."],
      parts: () => [0, 1, 2, 3].map((i): Part => ({ k: "save-bar", x: 22 + i * 8, y: 20, w: 6, h: 6, fill: INK.G, a: [pop(0.15 + i * 0.18)] })),
    },
  ],
  pokes: ["Hey! No cheats.", "Button mash detected.", "Game over? Never.", "Continue? Yes!"],
};

// Each decoration's rare visitor, by its id (seasons.ts).
export const RARES: Record<string, Cast> = { winter: WINTER, halloween: HALLOWEEN, newyear: NEWYEAR, spring: SPRING, autumn: AUTUMN, arcade: ARCADE };
