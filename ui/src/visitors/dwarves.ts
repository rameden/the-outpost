// New Year's visitors: Barnstorm's dwarves, dressed for the party. Who they are, what they say,
// and the odd jobs they do. (What a job is made of is in visit.ts; the moves and the shared jobs
// are in moves.ts.)

import { CREW, INK, POST, RING, SPARK, STAR, blink, burst, d, digit, drift, dyed, fly, gone, juggle, list, lob, nap, notes, number, pop, present, reach, rise, sparks, sweep, swing, throws, turn, twinkle, upright, wipe } from "./moves.ts";
import { pick, type Cast, type Drawing, type Job, type Look, type Paint, type Part } from "./visit.ts";

// A dwarf, as Barnstorm draws its builders (egg/gremlins.ts) but out of its work clothes: a
// striped party hat with a pom-pom, sunglasses, the ginger beard, a purple jacket with a gold
// button. Two frames for its legs.
const BODY = [
  "....Y....", // a pom-pom
  "...PPP...", // the party hat, and its stripe
  "..CCCCC..",
  ".PPPPPPP.",
  ".SKKSKKS.", // sunglasses
  ".BBSNSBB.", // a nose, in its beard
  "JJBBBBBJJ", // the jacket's shoulders
  "JJJBBBJJJ",
  ".JJJYJJJ.", // and its button
];
const DWARF_PAINT: Paint = { Y: "#ffd84a", P: "#e0409a", C: "#35c4c9", S: "#f0b98a", K: "#14181f", B: "#c8641e", N: "#d9866a", J: "#7d48c4", T: "#3d4a94", F: "#c9ced8" };
// The jacket's sparkle: a few bright stitches, one lot and then the other, and a glint on a lens.
const BLANK = ".........";
const GLITTER_PAINT: Paint = { W: "#ffffff", Y: "#fff0a8", s: "#8e96a6" };
const GLITTER: [Drawing, Drawing] = [
  { rows: [BLANK, BLANK, BLANK, BLANK, BLANK, BLANK, "W........", ".......Y.", "..W......", BLANK, BLANK], paint: GLITTER_PAINT },
  { rows: [BLANK, BLANK, BLANK, BLANK, "..s......", BLANK, "........Y", ".W.......", "......W..", BLANK, BLANK], paint: GLITTER_PAINT },
];

// The year being seen in: next year's from July on, this year's until then.
export const year = (now = new Date()) => String(now.getFullYear() + (now.getMonth() >= 6 ? 1 : 0));

// ---------- What's said ----------

// As one turns up, more often than not...
const GREETINGS = [
  "Happy New Year!", "Out with the old!", "In with the new!", "Cheers to you, boss!", "New year, same beard.",
  "Is it midnight yet?", "Party's this way, right?", "Ten! Nine! Oh. Early.", "Mind the confetti.", "Auld lang what-now?",
  "Fresh year. Barely used.", "Shades on. It's bright in here.", "Jacket's new. Thanks for noticing.", "Here's to a tidy backlog.",
  "May your builds be green.", "A toast! To toast. And to you.", "Should old acquaintance… hello!", "Resolution one: more parties.",
  "Twelve grapes. I ate eleven.", "First footing! That's me.", "I brought the sparkle.", "Year's young. So am I. Ish.",
  "Don't wait up. Actually, do.", "Midnight's my lunchtime.", "Pop the cork, mind the cat.", "Somebody say countdown?",
  "Dressed up, somewhere to go.", "Best year yet. I've decided.", "Glitter gets everywhere. Sorry.", "This year: fewer meetings.",
  "Lang may your lum reek!", "Kiss at midnight? I'm busy.", "Calendar's upside down again.", "Happy Hogmanay!",
  "New page. New year. New me.", "Who's got the party poppers?", "The mine's shut. Party's open.", "Fizz o'clock.",
  "Still writing last year's date?", "Raise a glass. Any glass.", "Three hundred and sixty-five to go.", "Clean slate! I polished it.",
  "Make a wish. No, that's birthdays.", "Sequins are a lifestyle.", "I never take the shades off.", "Bring on the next one!",
  "Same time next year?", "Here for a good time. Briefly.", "Beard's trimmed. Special occasion.", "Good riddance, old year!",
  "Ring out the old!", "Ring in the new!", "Everybody conga!", "One more song, then bed.", "Tonight we sparkle.",
  "Hats on. Year's turning.", "Lucky year, this one. I can tell.", "Here's to new adventures!", "Onwards! And upwards. Mostly.",
  "A fine vintage, this year.", "Bubbles for everyone!", "January can wait.", "Health, wealth and snacks!",
  "Stroke of midnight, stroke of luck.", "Diet starts tomorrow.", "Gym in January. Probably.", "The pickaxe has the night off.",
  "Swapped the helmet for a hat.", "Dig tomorrow. Dance tonight.", "It's a new dawn. Nearly.",
] as const;

// ---------- The drawings ----------

const WRAPS: Paint[] = [
  { R: "#f1c84b", r: "#c9a233", Y: "#f3f5f8" },
  { R: "#7d48c4", r: "#5f3499", Y: "#ffd84a" },
  { R: "#2a3566", r: "#1d2650", Y: "#c9ced8" },
  { R: "#e0409a", r: "#b82f7c", Y: "#ffd84a" },
];
const PARTY_HAT = d("..Y..", "..P..", ".PPP.", ".MMM.", "PPPPP");
const SHADES = d("KKKKK", "KK.KK");
const BOW_TIE = d("R...R", "RRKRR", "R...R");
const FLUTE = d("W.W", "WYW", "WYW", ".W.", ".W.", "WWW"); // a glass of fizz
const BALLOON = d(".111.", "11111", "11111", ".111.", "..S..", "..S..", "..S..");
const MASK = d("V.V.V", "VKVKV", ".VVV.");
// Confetti, swept up.
const PILE = d("...12....", ".3Y4P16..", "2P13Y42M5", "451P23Y16");
const ROLL = d("PP", "PP");
const STREAMER = d("P......", ".P.....", "..PP...", "....P..", "...P...", "..P....", "...PP..", ".....P.");
const CUSHION = d(".PPP.", "PPPPP", "YPPPY");
const ORB = d(".S.", "SWS", ".s.");
const BOTTLE = d(".Y.", ".Y.", ".G.", "GGG", "GWG", "GWG", "GGG");
const ROCKET = d(".R.", "RRR", "WWW", "RRR", "WWW", ".n.", ".n.", ".n.");
const FLAME = d(".O.", "OYO");
// A firework, opened out (1 is the colour it's dyed).
const BOOM = d("1...1...1", ".1..1..1.", "..1...1..", "....Y....", "11.Y.Y.11", "....Y....", "..1...1..", ".1..1..1.", "1...1...1");
const POPPER = d("Y..", "PYY", "Y..");
const HORN = d("..Y", "YYY", "..Y");
const BLOWER = d("PYPYPYP");
const POLE = d(...Array<string>(12).fill("N"));
const MAST = d(...Array<string>(18).fill("A"));
// A mirror ball, and the same a moment later, the light having moved round it.
const MIRROR = [d(".SWS.", "SWSSs", "WSSss", "SSsss", ".sss."), d(".SSS.", "SSWSs", "SWSss", "SSsss", ".sss.")];
const STICK = d("A", "A", "A", "A", "A");
// A clock at five to, and at midnight.
const CLOCK = [d(".KKKKK.", "KRWWWWK", "KWRRWWK", "KWWKWWK", "KWWWWWK", "KWWWWWK", ".KKKKK."), d(".KKKKK.", "KWWRWWK", "KWWRWWK", "KWWKWWK", "KWWWWWK", "KWWWWWK", ".KKKKK.")];
const GNIR = d(".Y", "Y.", "Y.", ".Y"); // a ring of the bell, the other way round
const CAMERA = d("...K.", "KKKKK", "KSSKK", "KKKKK", "..A..", ".A.A.", "A...A");
const FLASH = d("..W..", ".WYW.", "WYWYW", ".WYW.", "..W..");
const PRINT = d("WWW", "WMW", "WWW");
const DECK = d("KKKKKKKKKKK", "KVVVVVVVVVK", "K.........K", "K.........K");
const DISC = [d(".K.", "KYK", ".K."), d("K.K", ".Y.", "K.K")];
const BIG_BELL = d("..YYY..", ".YYYYY.", ".YYyYY.", ".YYyYY.", "YYYYYYY", "YYYYYYY", "...K...");
const CONE = d(".R.", "RYR", "RRR", "YRY");
const COUPE = d("S.S", "SSS", ".S.", "SSS");

// How high a rocket goes: well up the window, however short the window.
const UP = "min(230px, 55vh)";
// A blower, out and back, over and over.
const TOOT = "v-reach .5s steps(4, jump-none) calc(var(--work) * .1) infinite alternate both";

// ---------- The jobs ----------

const JOBS: Job[] = [
  present({
    hello: ["Party favour for you!", "Not till midnight. Oh, go on, then.", "From all of us down the mine.", "It's not socks. Christmas did socks."],
    done: ["Wear it tonight.", "Suits you.", "One size fits all dwarves.", "No refunds after midnight.", "Thought of you when I saw it.", "There's glitter in the box. Sorry."],
  }, WRAPS, [PARTY_HAT, SHADES, STAR, BOW_TIE, d(".W.W.", ".WYW.", ".WYW.", "..W..", ".WWW."), MASK]),
  wipe({
    hello: ["Fingerprints. Last year's.", "Can't see the fireworks through that.", "A clean screen for a clean slate.", "Hold still. Bit of last year on you."],
    done: ["New year, new shine.", "Could see midnight coming in that.", "Sparkles like my jacket.", "Not a smudge of last year left.", "Spotless. Like my record."],
  }),
  sweep({
    hello: ["Confetti. Already.", "Who threw all this? Besides me.", "Party's barely started. Look at it.", "Broom's the only one not dancing."],
    done: ["Swept. Throw some more.", "Ready for the next round.", "That's last year, in a pile.", "Somebody will only do it again. Me.", "Floor's fit for dancing."],
  }, PILE),
  {
    // The confetti that's piled up along the bottom of the window (scenes/Ground.tsx): swept back
    // towards the edge, a stretch at a time (as the pile asks, when it's nearly full, and now and then).
    ...sweep({
      hello: ["That pile's up to my beard.", "Somebody's been very festive.", "Can't dance in this.", "Broom's out. Mind your toes.", "I've lost a shoe in here."],
      done: ["Clear floor. For now.", "That's a dance floor, that is.", "Found my shoe.", "Back in the bin till midnight."],
    }, PILE),
    name: "sweep-up", ground: true, share: 1,
  },
  throws("streamer", {
    hello: ["Psst. Catch!", "Streamer coming over!", "Mind your head!", "This one's got some reach."],
    done: ["Decorating. Technically.", "It'll come down by March.", "Got some height on that.", "That's staying there, isn't it.", "Festive!"],
  }, ROLL, STREAMER),
  {
    name: "cork", ms: 3800,
    hello: ["Stand back. I've shaken it.", "This cork's got a mind of its own.", "Point it away from the monitor.", "Glasses ready?"],
    done: ["Nobody saw where that went.", "Half's on the floor. Tradition.", "Cheers!", "That's the good stuff.", "Mind the ceiling next time."],
    held: () => [{ k: "held-bottle", ...BOTTLE, x: 17, y: 6, on: ["in", "hello"] }],
    // Set down, the cork goes, and the fizz comes up after it.
    parts: () => [
      { k: "bottle", ...BOTTLE, x: 20, y: 0 },
      lob("cork", d("n"), 23, 21, 46, -56, 0.3, 0.9, 21),
      ...[d("W"), d("Y"), d("W"), d("Y")].map((fizz, i): Part => ({ k: "fizz", ...fizz, x: 23, y: 21, vars: { "--dx": `${(i - 1.5) * 9}px`, "--dy": "-28px" }, a: [drift(0.32, 1, i * 0.25)] })),
      ...sparks(0.36, [[8, 34], [42, 30]]),
    ],
  },
  {
    name: "rocket", ms: 4200, pose: "jump",
    hello: ["Light the blue touchpaper…", "One rocket. Stand well back.", "It said 'outdoor use'. Hmm.", "Ooh. This is a big one."],
    done: ["Oooh. Aaah.", "And that was the small one.", "Did you see the colours?", "Nobody tell the smoke alarm.", "Worth every penny."],
    // The fuse burns, up it goes, and it opens out where it stops.
    parts: (v) => [
      {
        k: "rocket", x: 24, y: 0, w: 9, h: 24, vars: { "--dy": `calc(${UP} * -1)` }, a: [pop(0.04), fly(0.34, 0.24, "ease-in"), gone(0.58)],
        kids: [{ k: "rocket-body", ...ROCKET, x: 0, y: 0 }, { k: "rocket-flame", ...FLAME, x: 0, y: 3, a: [twinkle(0.16, 0.16)] }],
      },
      { k: "boom", ...dyed(BOOM, "1", pick(CREW, v.a)), x: 15, y: UP, a: [burst(0.58, 0.3)] },
      { k: "boom", ...dyed(BOOM, "1", pick(CREW, v.b)), x: 36, y: `calc(${UP} - 26px)`, a: [burst(0.68, 0.28)] },
      { k: "boom", ...dyed(BOOM, "1", "Y"), x: -6, y: `calc(${UP} - 16px)`, a: [burst(0.76, 0.22)] },
    ],
  },
  {
    name: "popper", ms: 3600, pose: "still",
    hello: ["Pull the string. No, I will.", "Fingers in ears.", "Party popper! Last one in the box.", "Three, two…"],
    done: ["Bang!", "That's the hoovering for a week.", "Smells like a party now.", "Got any more of these?", "Right in the keyboard. Sorry."],
    held: () => [{ k: "held-popper", ...POPPER, x: 17, y: 9 }],
    parts: () => [
      ...CREW.map((c, i): Part => lob("bit", d(c), 12, 12, 16 + i * 13, -24 - ((i * 7) % 3) * 10, 0.22 + (i % 2) * 0.03, 0.8 + (i % 3) * 0.1, 12)),
      ...sparks(0.22, [[14, 22]]),
    ],
  },
  {
    name: "horn", ms: 3600, pose: "still",
    hello: ["Cover your ears. Or don't.", "I've been practising.", "One toot for luck.", "Is this thing loud? Let's see."],
    done: ["Toot!", "The neighbours love that.", "That's the whole tune.", "Again at midnight.", "My best yet."],
    held: () => [{ k: "held-horn", ...HORN, x: 17, y: 12 }],
    parts: () => [{ k: "blower", ...BLOWER, x: 12, y: 15, a: [TOOT] }, ...notes(32, 24, 0.12)],
  },
  {
    name: "banner", ms: 4400,
    hello: ["Hold the other end? No? Fine.", "Last year's banner. Wrong year.", "Somebody has to put the year up.", "Is it straight? Be honest."],
    done: ["Looks good on you, that year.", "Got the number right this time.", "Straight enough.", "That'll do till next year.", "Read it and cheer."],
    // Two posts, a banner between them, and the year a figure at a time.
    parts: () => [
      { k: "post", ...POLE, x: 20, y: 0, a: [rise(0, 0.12)] }, { k: "post", ...POLE, x: 86, y: 0, a: [rise(0.04, 0.12)] },
      { k: "banner", x: 23, y: 15, w: 63, h: 21, fill: "#2a3566", a: [reach(0.14, 0.14, 7)] },
      number(year(), 32, 18, 0.34),
      ...sparks(0.86, [[12, 42], [92, 40], [52, 44]]),
    ],
  },
  {
    name: "ball", ms: 4600, pose: "still",
    hello: ["Ball's ready to drop.", "Watch the ball. Not me. The ball.", "This is the big moment.", "Here it comes…"],
    done: ["And there's your year!", "Dropped it. On purpose, for once.", "Happy New Year, then!", "Same again in twelve months.", "Right on time."],
    // Down the mast a notch at a time, and the year lights up as it lands.
    parts: (v) => [
      { k: "post", ...MAST, x: 30, y: 0, a: [rise(0, 0.14, 9)] },
      { k: "drop-ball", ...MIRROR[0], x: 24, y: 42, vars: { "--dy": "36px" }, a: [pop(0.16), fly(0.22, 0.5, "steps(12, jump-none)")] },
      number(year(), 44, 6, 0.74, 0.03),
      { k: "boom", ...dyed(BOOM, "1", pick(CREW, v.a)), x: 18, y: 54, a: [burst(0.76, 0.24)] },
      ...sparks(0.78, [[12, 30], [92, 28], [60, 36]]),
    ],
  },
  {
    name: "disco", ms: 4400, pose: "dance",
    hello: ["Who turned the lights down? Good.", "Mirror ball's up. Floor's open.", "This is my song!", "Make room. I need room."],
    done: ["Still got it.", "Knees will know about that tomorrow.", "And that's how it's done.", "Somebody get me a drink.", "They don't teach that down the mine."],
    parts: () => [
      { k: "post", ...MAST, x: 34, y: 0, a: [rise(0, 0.12, 9)] },
      { k: "mirror-ball", ...MIRROR[0], x: 28, y: 54, a: [turn(0.14, 0.4)] }, { k: "mirror-ball", ...MIRROR[1], x: 28, y: 54, a: [turn(0.14, 0.4, true)] },
      ...CREW.map((c, i): Part => ({ k: "speck", x: [8, 58, 16, 66, 0, 48][i], y: [40, 46, 64, 28, 20, 72][i], w: 3, h: 3, fill: INK[c], a: [twinkle(0.2, 0.6, i * 0.1)] })),
    ],
  },
  {
    name: "toast", ms: 3600, pose: "still",
    hello: ["A toast!", "Charge your glasses.", "I'd like to say a few words. Three.", "To absent friends. And present ones."],
    done: ["Happy New Year, all!", "To the next one!", "Bottoms up.", "Bubbles went up my nose.", "Here's to you."],
    held: () => [{ k: "held-glass", ...FLUTE, x: 18, y: 12 }],
    parts: () => [
      ...[d("Y"), d("W"), d("Y")].map((fizz, i): Part => ({ k: "fizz", ...fizz, x: 7, y: 30, vars: { "--dx": `${(i - 1) * 7}px`, "--dy": "-24px" }, a: [drift(0.1, 1.2, i * 0.4)] })),
      ...sparks(0.4, [[18, 38], [-6, 42]]),
    ],
  },
  {
    name: "sparkler", ms: 3800, pose: "still",
    hello: ["Got a light?", "Watch me write my name.", "Arm's length. I know.", "Last sparkler in the packet."],
    done: ["That said 'dwarf'. Trust me.", "Bucket of sand's over there.", "Never gets old.", "Fizzled. Like last year.", "Pretty, that."],
    held: () => [{ k: "held-sparkler", ...STICK, x: 22, y: 9 }],
    parts: () => [
      ...([[5, 24], [11, 29], [8, 19], [15, 23]] as const).map(([x, y], i): Part => ({ k: "spark", ...SPARK, x, y, a: [twinkle(0.04, 0.3, i * 0.08)] })),
      ...[d("Y"), d("O"), d("W")].map((ember, i): Part => ({ k: "ember", ...ember, x: 9, y: 24, vars: { "--dx": `${(i - 1) * 14 + 6}px`, "--dy": "-26px" }, a: [drift(0.08, 0.9, i * 0.3)] })),
    ],
  },
  {
    name: "dance", ms: 4400, pose: "dance",
    hello: ["Brought my own dance floor.", "Clear a space!", "One dance before the bells.", "Shoes are polished. Watch."],
    done: ["Ta-da.", "The floor folds away. Clever, eh?", "Out of puff. Worth it.", "Next year: lessons.", "Nobody films that. Agreed?"],
    // Four squares of floor that light turn about, under its feet.
    parts: () => [
      ...[0, 1, 2, 3].map((i): Part => ({ k: "tile", x: -26 + i * 13, y: 0, w: 13, h: 3, fill: INK[CREW[i]], a: [pop(0.02 + i * 0.03), blink(0.16, 0.8, (i % 2) * 0.4)] })),
      ...notes(14, 34),
    ],
  },
  {
    name: "balloons", ms: 4400,
    hello: ["Blew these up myself. Dizzy now.", "Balloons! Mind the pointy hat.", "Let them go at midnight. Or now.", "One, two, three…"],
    done: ["Up they go.", "They'll be on the ceiling till June.", "Should've tied a wish to one.", "Bye, then.", "The red one's my favourite."],
    held: () => [{ k: "held-balloon", ...BALLOON, x: 20, y: 12, on: ["in", "hello"] }],
    parts: () => [0, 1, 2].map((i): Part => ({
      k: "balloon", ...dyed(BALLOON, "1", CREW[i * 2]), x: 6 + i * 12, y: 12 + (i % 2) * 6,
      vars: { "--dx": `${-24 + i * 30}px`, "--dy": "-260px" }, a: [fly(0.18 + i * 0.14, 0.6, "ease-in"), gone(0.8 + i * 0.07)],
    })),
  },
  {
    name: "clock", ms: 4200, pose: "still",
    hello: ["What time do you make it?", "Five to. Nobody panic.", "Clock's a bit slow. I'll help it.", "Shh. Nearly."],
    done: ["Midnight! Near enough.", "And that's the bells.", "Happy New Year! Officially.", "It's tomorrow already.", "Twelve on the dot. Dwarf time."],
    // Five to, then midnight, and it rings.
    parts: () => [
      { k: "post", ...POST, x: 30, y: 0, a: [rise(0, 0.12)] },
      { k: "clock", ...CLOCK[0], x: 21, y: 24, a: [pop(0.14), gone(0.5)] }, { k: "clock", ...CLOCK[1], x: 21, y: 24, a: [pop(0.5)] },
      { k: "ring", ...RING, x: 45, y: 30, a: [twinkle(0.52, 0.3)] }, { k: "ring", ...GNIR, x: 12, y: 30, a: [twinkle(0.52, 0.3)] },
      ...sparks(0.6, [[8, 50], [50, 52], [28, 58]]),
    ],
  },
  list("resolutions", {
    hello: ["My resolutions. Don't laugh.", "Let's see how last year's went.", "One: be taller. Hmm.", "Wrote these in pen, like a fool."],
    done: ["Two out of three. I'll take it.", "The gym one never lasts.", "Same list as last year, mind.", "Be taller: no. Rest: yes.", "Starting Monday."],
  }, "cross"),
  {
    name: "countdown", ms: 4200, pose: "hop",
    hello: ["Everybody ready?", "From three. Ten's too long.", "Here we go!", "All together now!"],
    done: ["Happy New Year, everyone!", "And we're in!", "Made it. Another one.", "I always go early. Not this time.", "That's the old one gone."],
    // Three, two, one over its head, and then the lot goes up.
    parts: (v) => [
      upright(-5, 45, 9, 15, [3, 2, 1].map((n, i): Part => ({ k: "digit", ...digit(n), x: 0, y: 0, a: [pop(0.06 + i * 0.22), gone(0.28 + i * 0.22)] }))),
      { k: "boom", ...dyed(BOOM, "1", pick(CREW, v.a)), x: -14, y: 44, a: [burst(0.72, 0.26)] },
      ...sparks(0.74, [[-26, 40], [18, 46], [-4, 66]]),
    ],
  },
  juggle({
    hello: ["Mirror balls. Three. Watch.", "Party trick. Mind your drink.", "Learnt this for tonight.", "No hands! No. Hands."],
    done: ["And for my next trick: a sit down.", "Easier without the shades.", "Dropped none. Witnesses?", "Four next year. Resolution.", "Thank you. I'm here all night."],
  }, [ORB, dyed(ORB, "S", "Y"), dyed(ORB, "S", "P")]),
  nap({
    hello: ["Resting my eyes till midnight.", "Wake me for the bells.", "Peaked too early.", "Five minutes. Then conga."],
    done: ["Did I miss it?", "What year is it?", "Shades hide a lot.", "Second wind! Here we go.", "I was listening. Go on."],
  }, CUSHION),
  {
    name: "photo", ms: 3800, pose: "still",
    hello: ["One for the album.", "Everybody say 'next year'!", "Get my good side. Both are good.", "Timer's on. Don't blink."],
    done: ["I blinked. Shades, though.", "That's the mantelpiece sorted.", "Frame it.", "Same pose every year.", "Send me a copy."],
    // A camera on its legs: two flashes, and the picture comes out.
    parts: () => [
      { k: "camera", ...CAMERA, x: 34, y: 0, a: [pop(0.04)] },
      { k: "flash", ...FLASH, x: 22, y: 12, a: [burst(0.36, 0.12)] }, { k: "flash", ...FLASH, x: 22, y: 12, a: [burst(0.58, 0.12)] },
      lob("print", PRINT, 34, 12, -10, -12, 0.76, 0.6, 12),
    ],
  },
  {
    name: "dj", ms: 4400, pose: "sway",
    hello: ["Requests? I've got two records.", "DJ Beard on the decks.", "This one goes out to you.", "Turn it up. No, up."],
    done: ["That's my set.", "Tip jar's over there.", "Both records, back to back.", "The crowd went mild.", "Same again at one."],
    parts: () => [
      { k: "deck", ...DECK, x: 18, y: 0, a: [rise(0, 0.14, 4)] },
      ...[21, 39].flatMap((x): Part[] => [{ k: "disc", ...DISC[0], x, y: 12, a: [turn(0.18, 0.3)] }, { k: "disc", ...DISC[1], x, y: 12, a: [turn(0.18, 0.3, true)] }]),
      ...notes(26, 26, 0.24),
    ],
  },
  {
    name: "bell", ms: 4200, pose: "still",
    hello: ["Somebody's got to ring it in.", "Twelve bongs. I'll do three.", "Mind your ears.", "Borrowed this from a tower."],
    done: ["Rung in. Properly.", "They heard that down the mine.", "Bong. As promised.", "My teeth are still going.", "Out with the old, in with the bong."],
    // Hung in a frame, and swung.
    parts: () => [
      { k: "post", ...POLE, x: 20, y: 0, a: [rise(0, 0.12)] }, { k: "post", ...POLE, x: 50, y: 0, a: [rise(0.03, 0.12)] },
      { k: "beam", x: 20, y: 36, w: 33, h: 3, fill: INK.N, a: [pop(0.14)] },
      { k: "big-bell", ...BIG_BELL, x: 26, y: 15, a: [pop(0.2), swing(0.5, 0.3)] },
      { k: "ring", ...RING, x: 58, y: 20, a: [twinkle(0.32, 0.5)] }, { k: "ring", ...GNIR, x: 10, y: 20, a: [twinkle(0.32, 0.5, 0.25)] },
      ...sparks(0.5, [[4, 44], [62, 46]]),
    ],
  },
  {
    name: "fountain", ms: 4000,
    hello: ["Indoor fireworks. It says so.", "Light it and step back. Stepping.", "This one just fizzes. Promise.", "Bit of sparkle for the floor."],
    done: ["Pretty.", "Smells of bonfire night now.", "That was the quiet one.", "No scorch marks. Don't check.", "Got a whole box of those."],
    parts: () => [
      { k: "cone", ...CONE, x: 28, y: 0, a: [pop(0.04)] },
      ...["Y", "W", "O", "Y", "P", "M", "W"].map((c, i): Part => ({ k: "spray", ...d(c), x: 31, y: 12, vars: { "--dx": `${(i - 3) * 9}px`, "--dy": `${-38 - (i % 3) * 9}px` }, a: [drift(0.14, 0.9, i * 0.13)] })),
      ...sparks(0.3, [[12, 44], [48, 48], [30, 60]]),
    ],
  },
  {
    name: "tower", ms: 4600,
    hello: ["Nobody breathe.", "Six glasses. One steady hand.", "Seen this done at a wedding.", "Stand back. Structural fizz."],
    done: ["Not a drop spilt. Much.", "Take one from the top. The top!", "And that's engineering.", "Dwarves built it. It'll hold.", "Help yourself."],
    // A pyramid of glasses, set out from the bottom up, and filled from the top down.
    parts: () => {
      const glasses = [[20, 0], [32, 0], [44, 0], [26, 12], [38, 12], [32, 24]] as const;
      return [
        ...glasses.map(([x, y], i): Part => ({ k: "coupe", ...COUPE, x, y, a: [pop(0.04 + i * 0.07)] })),
        ...[...glasses].reverse().map(([x, y], i): Part => ({ k: "fizz", x: x + 3, y: y + 9, w: 3, h: 3, fill: INK.Y, a: [pop(0.52 + i * 0.07)] })),
        ...sparks(0.94, [[12, 30], [58, 26], [34, 44]]),
      ];
    },
  },
];

export const DWARF: Look = { name: "dwarf", frames: [[...BODY, "..TT.TT..", ".FF...FF."], [...BODY, "...T.T...", "..FF.FF.."]], paint: DWARF_PAINT, glitter: GLITTER };
// When something happens in the camp.
const ON: Cast["on"] = {
  start: { jobs: ["rocket", "horn"], hello: ["And they're off!", "Toot toot, good luck!", "Off you go, back by midnight!"] },
  done: { jobs: ["cork", "popper", "toast", "fountain"], hello: ["Pop the cork, that one's done!", "Here's to that one!", "Cheers to a job well done!"] },
  failed: { jobs: ["clock", "dj"], hello: ["Next year's resolution: try again.", "Shake it off, the night's young.", "Not every firework goes up."] },
  merged: { jobs: ["sparkler", "balloons", "countdown"], hello: ["Merged! Three, two, one... in!", "Into the new year it goes!", "Raise a glass, it's in!"] },
};
// When you click one.
const POKES = ["Mind the jacket, it's sequins!", "Whoa, careful with the bubbly!", "Happy New Year to you too!", "Is it midnight yet?"];

export const DWARVES: Cast = { id: "dwarves", event: "camp:dwarf", looks: [DWARF], greetings: GREETINGS, jobs: JOBS, on: ON, pokes: POKES };
