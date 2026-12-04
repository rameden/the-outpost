// Autumn's look for Descent: the critters' squirrel (visitors/critters.ts) riding a big red leaf down
// a slope of hay bales, pumpkins and rakes left lying tines-up, over drifts of fallen leaves, past the
// hedgehog out for a ride of its own, with a hollow log for shelter and a big sleepy bear in a
// nightcap on your tail, who'd much rather be hibernating. Leaves fall through the haze.
//
// Only pictures and words: every hitbox is slope.ts's, whatever's drawn. (What a look must hold, and
// the sizes it can't change, are in ../looks.ts and its test.) Only types come from ../looks.ts,
// since it imports this file.

import type { Drawing, Look, Paint } from "../looks.ts";
import { CRITTERS } from "../../visitors/critters.ts";

const mirror = (d: Drawing): Drawing => ({ paint: d.paint, rows: d.rows.map((r) => [...r].reverse().join("")) });
const visitor = (name: string): Paint => CRITTERS.looks.find((l) => l.name === name)!.paint;

// ---------- The rider: a squirrel on a leaf ----------
// The squirrel's own paint (brown fur, a paler tail, a cream belly, a pink nose, dark paws), on a big
// red-orange leaf with a darker edge and vein, its stem curled up at the back like a ski's tip.
const SQUIRREL: Paint = { ...visitor("squirrel"), X: "#d9541e", V: "#8e3412" };

// Straight down: face on, arms out, the tail up behind, the leaf's tip pointing down the slope.
const down: Drawing = {
  paint: SQUIRREL,
  rows: [
    "...N...N.....",
    "..NNNNNNN.nn.",
    "..NKNNNKNnnnn",
    "..NNNRNNNnnnn",
    "...NCCCN.nnnn",
    "..NNCCCNNnnn.",
    ".N.NCCCN.Nn..",
    ".VXNCCCNXVn..",
    ".VXNNNNNXV...",
    ".VXXTXTXXV...",
    ".VXXXVXXXV...",
    "..VXXVXXV....",
    "...VXVXV.....",
    "....VVV......",
    ".....V.......",
  ],
};
const slight: Drawing = {
  paint: SQUIRREL,
  rows: [
    "...N...N.....",
    "..NNNNNNN.nn.",
    "..NNKNNNKnnnn",
    "..NNNNRNNnnnn",
    "...NCCCN.nnnn",
    "..NNCCCNNnnn.",
    ".N.NCCCN..Nn.",
    ".VXNCCCNXVn..",
    ".VXNNNNNXV...",
    ".VXXTXTXXV...",
    "..VXXXVXXXV..",
    "...VXXXVXXV..",
    "....VXXXVXV..",
    ".....VVXXVV..",
    ".......VVV...",
  ],
};
const steep: Drawing = {
  paint: SQUIRREL,
  rows: [
    "...N...N......",
    "..NNNNNNN.nn..",
    "..NNKNNNKnnnn.",
    "..NNNNNRNnnnn.",
    "...NCCCN.nnnn.",
    "..NNCCCNNnnn..",
    ".N.NCCCN..N...",
    "...NCCCN.n....",
    ".VVNNNNNVV....",
    ".VXXTXXTXXVV..",
    "..VXXXXVXXXXV.",
    "...VVXXXXVXXXV",
    ".....VVXXXXVXV",
    ".......VVVVVVV",
  ],
};
// Side on, facing right: the tail curled up behind, a paw out in front, the leaf flat under the
// feet with its stem curled up at the back and its tip turned up in front.
const across: Drawing = {
  paint: SQUIRREL,
  rows: [
    ".nnn...........",
    "nnnnn.....N....",
    "nnnnnn...NNN...",
    "nn.nnnn.NNNNN..",
    "n...nnn.NNKNNN.",
    ".....nnNNNNNNNR",
    ".....nnNNCCNN..",
    "......nNCCCNNT.",
    "......NNCCCN...",
    "......NNNCCN...",
    "......NNNNNN...",
    "V.....TT..TT..V",
    "VVXXXXXXXXXXXXV",
    ".VVXXXVVVVXXVV.",
    "...VVVVVVVVV...",
  ],
};
// Down in a heap: the leaf flipped up over the squirrel, tail and paws everywhere.
const tumble: Drawing = {
  paint: SQUIRREL,
  rows: [
    "....VVVVV....",
    "..VVXXVXXVV..",
    ".VXXXXVXXXXV.",
    "VVVVVVVVVVVVV",
    "nn.NNNNNNN.T.",
    "nnnNKNNNKN.T.",
    ".nnNNNRNNNNN.",
    "..nNCCCCCN...",
    "TNNNCCCCCNNnn",
    "...NNNNNNN.nn",
    "...T.....T...",
  ],
};
// In the air with no trick on: the leaf level underneath, arms out for balance.
const air: Drawing = {
  paint: SQUIRREL,
  rows: [
    "....N...N......",
    "...NNNNNNN.nn..",
    "...NKNNNKNnnnn.",
    "...NNNRNNNnnnn.",
    "....NCCCN.nnnn.",
    "TNNNNCCCNNNNT..",
    "....NCCCN.nn...",
    "....NCCCN.n....",
    "....NNNNN......",
    "....T...T......",
    "VVXXXXXXXXXXXVV",
    ".VVXXXVVVXXXVV.",
    "...VVVVVVVVV...",
  ],
};
// From behind: two ears, the back of the head, and the whole tail fanned up the middle.
const back: Drawing = {
  paint: SQUIRREL,
  rows: [
    ".....nnn.....",
    "....nnnnn....",
    "...N.nnn.N...",
    "..NNNnnnNNN..",
    "..NNNnnnNNN..",
    "..NNNnnnNNN..",
    "...NNnnnNN...",
    ".N.NNNnNNN.N.",
    ".VXNNNNNNNXV.",
    ".VXNNNNNNNXV.",
    ".VXXTXXXTXXV.",
    ".VXXXXVXXXXV.",
    "..VXXXVXXXV..",
    "...VXXVXXV...",
    "....VVVVV....",
  ],
};
// A grab: tucked up, a paw down on the leaf's edge.
const grab: Drawing = {
  paint: SQUIRREL,
  rows: [
    "...............",
    "...nnn...N.N...",
    "..nnnnn.NNNNN..",
    ".nnnnnn.NKNKN..",
    ".nn..nnnNNRNN..",
    "......nNCCCNN..",
    "......nNCCCN...",
    ".....NNNNNNNN..",
    ".....TTNNNN.N..",
    ".........TT.N..",
    "VVXXXXXXXXXXXTV",
    ".VVXXXVVVVXXVV.",
    "...VVVVVVVVV...",
  ],
};
// The hedgehog out for a ride of its own: side on, prickles up, on a golden leaf.
const skier: Drawing = {
  paint: { ...visitor("hedgehog"), Y: "#e0a526", y: "#9a6a14" },
  rows: [
    "...s.s.s....",
    "..sSsSsSs...",
    ".sSsSsSsSN..",
    "sSsSsSsSNNN.",
    "SsSsSsSNNKNN",
    "sSsSsSsNNNNK",
    ".SsSsSsNNNN.",
    "..TT...TT..y",
    "yYYYYYYYYYYy",
    ".yyyyyyyyyy.",
  ],
};

// ---------- On the slope ----------
// A stack of hay bales (for a tree): two along the bottom and one on top, tied with twine, with a
// few wisps of straw blowing loose.
const tree: Drawing = {
  paint: { D: "#7a5a1c", H: "#e0b84a", h: "#b08a2e", r: "#8a3a1a" },
  rows: [
    "......H..h......",
    "....DDDDDDDD....",
    "....DHrHHrHD....",
    "....DhrHhrhD....",
    "....DHrhHrHD....",
    "....DhrHHrhD....",
    "DDDDDDDDDDDDDDDD",
    "DHrHHrHDDHrHHrHD",
    "DhrHhrhDDhrHhrhD",
    "DHrhHrHDDHrhHrHD",
    "DhrHHrhDDhrHHrhD",
    "DHrHhrHDDHrhHrHD",
    "DDDDDDDDDDDDDDDD",
  ],
};
// A pumpkin (for a rock): ribbed, with a curly green stem and a leaf.
const rock: Drawing = {
  paint: { O: "#e8862a", o: "#a8500e", P: "#f4a64a", G: "#4c6a2c", g: "#6f9a3c" },
  rows: [
    "......GGgg....",
    ".......Ggg....",
    "..ooooGooooo..",
    ".oOPOoOOPOoOo.",
    "oOPOOoOPOOoOOo",
    "oOPOOoOPOOoOOo",
    "oOOOOoOOOOoOOo",
    ".oOOOoOOOOoOo.",
    "..oooooooooo..",
  ],
};
// A rake left lying tines-up (for a stump), a leaf caught on one of its tines.
const stump: Drawing = {
  paint: { M: "#5a5f68", m: "#33373e", W: "#b07a3c", w: "#7a4f22", X: "#d9541e", V: "#8e3412" },
  rows: [
    "..XX............",
    "M.VXM.M.M.......",
    "M.M.M.M.M.......",
    "M.M.M.M.M.......",
    "MMMMMMMMM.......",
    "mmmmmmmmmWWWWWWW",
    ".........wwwwwww",
  ],
};
// A drift of fallen leaves (for a mogul): red, orange and gold, darker underneath.
const mogul: Drawing = {
  paint: { X: "#d9541e", O: "#e8862a", Y: "#e0a526", V: "#8e3412", B: "#7a4a22" },
  rows: [
    "......YVX......",
    "....VXOXYOV....",
    "...VOYXOXYXV...",
    "..VXOXYOXOYXV..",
    ".VYXOXYXOYXOXV.",
    "VXOYXOXYXOXYOXV",
    ".VBBBBBBBBBBBV.",
  ],
};
// The gates: hazel sticks topped with an acorn, a russet pennant on the left and a gold one on the right.
const flagLeft: Drawing = {
  paint: { b: "#6b4a2b", A: "#c98a3a", w: "#8a5a2b", R: "#c8401c", U: "#6b4a2b" },
  rows: [
    "..bbb..",
    "..AAA..",
    "...A...",
    "RRRw...",
    "RRRw...",
    ".RRw...",
    "..Rw...",
    "...w...",
    "...w...",
    "...w...",
    "..UUU..",
  ],
};
const flagRight: Drawing = {
  paint: { ...flagLeft.paint, Y: "#e0a526" },
  rows: flagLeft.rows.map((r) => [...r].reverse().join("").replace(/R/g, "Y")),
};

// ---------- The chase ----------
// A plank on a log: boards laid up a fallen log, a few leaves on them, the plank's end (its lip)
// pale so you see where it throws you, the log's sawn ends either side.
const ramp: Drawing = {
  paint: { k: "#4a2c16", P: "#c79a64", p: "#a37b45", L: "#f0d098", X: "#d9541e", Y: "#e0a526", B: "#6e4526", b: "#8a5a32", R: "#d2ad72", r: "#a37b45" },
  rows: [
    "....kkkkkkkkkkkkkk....",
    "....kPPpPPPpPPPpPk....",
    "....kPPpPPYpPPPpPk....",
    "....kPPpPPPpPPPpPk....",
    "....kPXpPPPpPPPpPk....",
    "....kPPpPPPpPPXpPk....",
    "....kPPpPPPpPPPpPk....",
    "....kLLLLLLLLLLLLk....",
    ".kkkkkkkkkkkkkkkkkkkk.",
    "kRrRkBbBbBbBbBbBbkRrRk",
    "kRRRkbBbBbBbBbBbBkRRRk",
    ".kkk.kkkkkkkkkkkk.kkk.",
  ],
};

// A hollow log, end on: an old trunk's rings round a doorway worn dark into its middle, moss and a
// pair of toadstools on top, leaves banked against it either side. The door is the middle 12
// letters (DOOR = 24 px) of its bottom rows, its worn rim just outside them: the gap you ski into is
// the gap you see.
const hut: Drawing = {
  paint: {
    B: "#4a2c16", b: "#6e4526", // the bark and under it
    R: "#d2ad72", r: "#b08a58", // the rings
    E: "#7a5030", K: "#1b1410", k: "#2e2219", // the rim worn round the way in, and the dark inside
    G: "#5f8a34", g: "#7fae46", // moss
    M: "#c8401c", m: "#f3dcb8", // the toadstools
    X: "#d9541e", O: "#e8862a", Y: "#e0a526", V: "#8e3412", // the leaves
  },
  rows: [
    "..........M...........mM............",
    ".........MmM.........MMMm...........",
    "..........m...GgGgG...m.............",
    "...........BGgGBbbbGgGBB............",
    "........BBBbbbbRRRRRRbbbbBBB........",
    "......BBBbbRRRrrrrrrrrRRRbbBBB......",
    ".....BBbbRRrrrrrRRRRrrrrrRRbbBB.....",
    "....BbbRRrrrRRREEEEEERRRrrrRRbbB....",
    "...BbbRrrrRRRrEEkkkkEErRRRrrrRbbB...",
    "..BbbRrrrRRrEEkkKKKKkkEErRRrrrRbbB..",
    ".BBbRrrRRRrrEkKKKKKKKKkErrRRRrrRbBB.",
    ".BbbRrrRRrrEkkKKKKKKKKkkErrRRrrRbbB.",
    "BBbRrrRRrrREkKKKKKKKKKKkERrrRRrrRbBB",
    "BbbRrrRRrRREkKKKKKKKKKKkERRrRRrrRbbB",
    "BbbRrRRrrRREKKKKKKKKKKKKERRrrRRrRbbB",
    "BbbRrRRrrRREKKKKKKKKKKKKERRrrRRrRbbB",
    "VXYRrrRRrRREKKKKKKKKKKKKERRrRRrrRYXV",
    "XOYXrrRRrrREKKKKKKKKKKKKERrrRRrXOYXO",
    "VXOYXOVRRrrEKKKKKKKKKKKKErrRRVXOYXOV",
    "XYXOYXOYXOVEKKKKKKKKKKKKEVXOYXOYXOYX",
  ],
};

// The bear: big, brown and very sleepy, in a striped nightcap with a bobble, lumbering down the slope
// at you face on, eyes barely open. Its letters are lower case, so the caught scene can paint it and
// the squirrel together.
const BEAR: Paint = {
  d: "#2a1a10", b: "#7a4a26", l: "#a8703e", m: "#e0c08a", k: "#14100c", // outline, fur, belly, muzzle, nose and eyes
  c: "#3b6ea8", p: "#f3e6c8", // the nightcap
  r: "#5a1a1a", t: "#e07a7a", w: "#fffaf0", // a yawning mouth, its tongue, its teeth
};
// Mid-lumber, one paw up and a foot off the ground (mirrored, the other way about).
const lumber: Drawing = {
  paint: BEAR,
  rows: [
    "................ddd..",
    ".......ddddddd.dpppd.",
    "......dcccccccddpppd.",
    ".....dpppppppcccdddd.",
    "....dcccccccccccd....",
    "..ddpppppppppppppdd..",
    ".dbldbbbbbbbbbbbbbdld",
    "dd.dbbbbbbbbbbbbbbd.d",
    "dbddbbddddbbbddddbbd.",
    "dbdbbbbkkbbbbbkkbbbd.",
    "dbdbbbbbbbmmmbbbbbbd.",
    "dbbbbbbbbmmkmmbbbbbd.",
    ".dbbbbbbbmmmmmbbbbd..",
    "..dbbbbbbbdddbbbbbdd.",
    "...dbbbllllllllbbbbbd",
    "...dbbllllllllllbdbbd",
    "...dbbllllllllllbddbd",
    "...dbbbllllllllbbd.dd",
    "....dbbbbbbbbbbbbd...",
    ".....dbbbbd.dbbbd....",
    ".....dbbbbd.ddddd....",
    ".....dddddd..........",
  ],
};
// Landed between strides: both feet down, paws low.
const landed: Drawing = {
  paint: BEAR,
  rows: [
    "................ddd..",
    ".......ddddddd.dpppd.",
    "......dcccccccddpppd.",
    ".....dpppppppcccdddd.",
    "....dcccccccccccd....",
    "..ddpppppppppppppdd..",
    ".dbldbbbbbbbbbbbbbdld",
    "..ddbbbbbbbbbbbbbbdd.",
    "...dbbddddbbbddddbd..",
    "...dbbbkkbbbbbkkbbd..",
    "...dbbbbbbmmmbbbbbd..",
    "...dbbbbbmmkmmbbbbd..",
    "....dbbbbmmmmmbbbd...",
    "..dddbbbbbdddbbbbddd.",
    ".dbbdbbllllllllbdbbd.",
    ".dbbdbllllllllllbdbbd",
    ".dbbdbllllllllllbdbbd",
    ".dbbdbbllllllllbbdbbd",
    "..ddddbbbbbbbbbbddddd",
    ".....dbbbbd.dbbbbd...",
    ".....dbbbbd.dbbbbd...",
    ".....dddddd.dddddd...",
  ],
};
// The pounce, when it's close: paws flung wide, eyes open at last and a huge grumpy yawn.
const pounce: Drawing = {
  paint: BEAR,
  rows: [
    ".................ddd.....",
    "........ddddddd.dpppd....",
    ".......dcccccccddpppd....",
    "......dpppppppcccdddd....",
    ".....dcccccccccccd.......",
    "...ddpppppppppppppdd.....",
    "..dbldbbbbbbbbbbbbbdldd..",
    "...ddbbbbbbbbbbbbbbbdd...",
    "....dbbdkkbbbbbkkdbbd....",
    "d.d.dbbdkkbbbbbkkdbbd.d.d",
    "ddddddbbbbmmmmmbbbbdddddd",
    "dbbbbbbbbmmmkmmmbbbbbbbbd",
    "dbbldbbbmdddddddmbbbdlbbd",
    "dddddbbbmdwrrrwdmbbbddddd",
    ".....dbbmdrrrrrdmbbd.....",
    ".....dbbmdrtttrdmbbd.....",
    ".....dbbbmdddddmbbbd.....",
    ".....dbbllllllllllbd.....",
    ".....dbllllllllllllbd....",
    ".....dbbllllllllllbbd....",
    "......dbbbbbbbbbbbbd.....",
    ".....dbbbd.....dbbbd.....",
    "....dbbbd.......dbbbd....",
    "....dddd.........dddd....",
  ],
};
// Before it comes: the nightcap and two sleepy eyes over a drift of leaves, a "z" drifting up.
const warn: Drawing = {
  paint: { ...BEAR, X: "#d9541e", O: "#e8862a", Y: "#e0a526", V: "#8e3412" },
  rows: [
    "....dddddd...dddd",
    "...dccccccd....d.",
    "..dppppppppd..d..",
    "..dbbbbbbbbd.dddd",
    "..dbddbbddbd.....",
    ".VXOYXOXYXOYV....",
    "VXOYXOXYXOYXOV...",
  ],
};

// Caught: the bear sits down with the squirrel hugged to its chest like a teddy and nods straight
// off to sleep, a z drifting up one side and then the other, the squirrel's tail flicking.
const CAUGHT_PAINT: Paint = { ...SQUIRREL, ...BEAR };
const caught: Drawing[] = [
  {
    paint: CAUGHT_PAINT,
    rows: [
      "dddd.................",
      "..d..................",
      ".d...................",
      "dddd.................",
      "...............ddd...",
      "......ddddddd.dpppd..",
      ".....dcccccccddpppd..",
      "....dpppppppcccdddd..",
      "...dcccccccccccd.....",
      ".ddpppppppppppppdd...",
      "dbldbbbbbbbbbbbbbdld.",
      ".ddbbbbbbbbbbbbbbdd..",
      "..dbbddddbbbddddbd...",
      "..dbbbbbbbbbbbbbbd...",
      "..dbbbbbbbmmmbbbbd...",
      "..dbbbbbbmmkmmbbbd...",
      "...dbbbbbmmmmmbbd....",
      "..ddbbbbbbdddbbbbdd..",
      ".dbbdbbbNbbbNbbbdbbd.",
      ".dbbdbbdNNNNNdbbdbbdn",
      ".dbbdbdNKNNNKNdbdbbnn",
      ".dbbdbdNNNRNNNdbdbbnn",
      ".dbbddddNCCCNddddbbn.",
      ".dbbbbbbbbbbbbbbbbbd.",
      "..ddddddNCCCNdddddd..",
      "..dbblldNNNNNdllbbd..",
      ".ddbblllTTlTTlllbbdd.",
      "dbbbdbbbbbbbbbbbdbbbd",
      "dbbbdddddddddddddbbbd",
      "ddddd...........ddddd",
    ],
  },
  {
    paint: CAUGHT_PAINT,
    rows: [
      ".................dddd",
      "...................d.",
      "..................d..",
      ".................dddd",
      "...............ddd...",
      "......ddddddd.dpppd..",
      ".....dcccccccddpppd..",
      "....dpppppppcccdddd..",
      "...dcccccccccccd.....",
      ".ddpppppppppppppdd...",
      "dbldbbbbbbbbbbbbbdld.",
      ".ddbbbbbbbbbbbbbbdd..",
      "..dbbddddbbbddddbd...",
      "..dbbbbbbbbbbbbbbd...",
      "..dbbbbbbbmmmbbbbd...",
      "..dbbbbbbmmkmmbbbd...",
      "...dbbbbbmmmmmbbd....",
      "..ddbbbbbbdddbbbbdd..",
      ".dbbdbbbNbbbNbbbdbbdn",
      ".dbbdbbdNNNNNdbbdbbnn",
      ".dbbdbdNKNNNKNdbdbbn.",
      ".dbbdbdNNNRNNNdbdbbd.",
      ".dbbddddNCCCNddddbbd.",
      ".dbbbbbbbbbbbbbbbbbd.",
      "..ddddddNCCCNdddddd..",
      "..dbblldNNNNNdllbbd..",
      ".ddbblllTTlTTlllbbdd.",
      "dbbbdbbbbbbbbbbbdbbbd",
      "dbbbdddddddddddddbbbd",
      "ddddd...........ddddd",
    ],
  },
];

export const AUTUMN: Look | null = {
  rider: { down, slight, steep, across },
  tumble,
  tree, rock, stump, mogul, flagLeft, flagRight, skier,
  spray: ["#d9541e", "#e8862a", "#e0a526", "#8e3412"],
  tracks: "rgba(122, 74, 34, 0.30)",
  ink: "#4a2a12",
  fall: { colors: ["#d9541e", "#e8862a", "#e0a526", "#b5713a"], count: 40, speed: 34, sway: 26 },
  ramp, hut,
  poses: { air, back, grab },
  chaser: { run: [lumber, landed, mirror(lumber), landed], pounce, warn },
  caught,
  words: { chaser: "the bear", hut: "the hollow log", caught: "The bear's got you! Nap time." },
};
