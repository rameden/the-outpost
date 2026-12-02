// Arcade: you fly a neon fighter, a slim cyan dart with magenta wings, firing pixel bolts; what
// comes at you is the machine's own trouble: bugs and glitching chips, a spinning spark, a corrupted
// cluster, a loose cartridge, a CRT in its steel bezel, a server rack for the carrier and a plug
// on its cable for the missile boat, and MAINFRAME at the end, a tower with a face. Its pixel
// techs mend the page in the Wreck. (All of it drawn for this: nobody's game.)

import type { Skin } from "../skins.ts";
import { mirror } from "./shapes.ts";

const CYAN = "#2ef2ff", PINK = "#ff3df0", GREEN = "#39ff8a", YELLOW = "#fff23a", VIOLET = "#8f6bff", ORANGE = "#ff9a1f", RED = "#ff4057";
const INK = "#14181f", DUSK = "#3b3f6b", WHITE = "#ffffff";

// The rack, as the carrier (bow up like the game's, and the same 17 by 41, so it's hit where it's
// drawn): a tall steel case with bays down it, a light at the side of each, and a fan at its foot.
function rackRows(): string[] {
  const WIDE = 17, LONG = 41;
  return Array.from({ length: LONG }, (_, r) => Array.from({ length: WIDE }, (_, c) => {
    if (r === 0 || r === LONG - 1 || c === 0 || c === WIDE - 1) return "D"; // the case
    if (r >= LONG - 8) return c >= 4 && c <= 12 ? ((r + c) % 2 ? "K" : "S") : "D"; // the fan, and the vents
    if (r % 5 === 1) return "S"; // the rails between bays
    if (c === 2) return r % 10 < 5 ? "G" : "R"; // the lights
    if (c >= 4 && c <= 13) return r % 5 === 3 && c % 3 === 0 ? "C" : "K"; // the bays' slots
    return "P";
  }).join(""));
}
// A plug on its cable (the boat: 9 by 21): the cable, then the housing, then the pins, nose up.
function plugRows(): string[] {
  const WIDE = 9, LONG = 21;
  return Array.from({ length: LONG }, (_, r) => Array.from({ length: WIDE }, (_, c) => {
    const edge = Math.abs(c - 4);
    if (r < 4) return edge === 1 ? "D" : edge === 0 ? "Y" : "."; // the pins
    if (r < 12) return edge === 4 || r === 4 ? "D" : r % 4 === 0 ? "S" : "P"; // the housing
    return edge <= 1 ? (edge === 1 ? "D" : "K") : "."; // the cable
  }).join(""));
}

export const arcade: Skin = {
  craft: "FIGHTER",
  boss: "MAINFRAME",
  player: {
    flicker: "F",
    paint: { C: CYAN, W: WHITE, D: "#0b6c7a", P: PINK, p: "#b3249f", Y: YELLOW, F: ORANGE },
    trail: [CYAN, PINK, YELLOW],
    rows: mirror([
      "......C",
      "......C",
      ".....CW",
      ".....CW",
      "....DCW",
      "....DCW",
      "..P.DCY",
      ".PP.DCC",
      "PPPDDCC",
      "PpPDDDC",
      "P.pDDDD",
      "P..D.DD",
      "...D.F.",
      "....F..",
    ]),
  },
  // A pixel bolt: a white heart in cyan.
  shot: { paint: { W: WHITE, C: CYAN }, rows: [".W.", "CWC", "CWC", ".C."] },
  enemies: {
    // A small bug, all legs and two black eyes.
    scout: {
      upright: true, paint: { G: GREEN, D: "#1fb860", K: INK },
      rows: mirror(["D....", ".D...", "..DDD", ".DGGG", "DDGKG", ".DGGG", "D.DGG", "D..D."]),
    },
    // A bigger one, with a violet back.
    leader: {
      upright: true, paint: { G: GREEN, D: "#1fb860", K: INK, V: VIOLET, Y: YELLOW },
      rows: mirror(["D.....", ".D....", "..DDDD", "..DVVV", ".DVVYV", "DDGGKG", ".DGGGG", "D.DGGV", "D..DD."]),
    },
    // A glitching chip, a slice of it slipped sideways.
    ace: {
      upright: true, paint: { H: PINK, C: CYAN, K: INK },
      rows: [".HHHHHHH.", "HHKHHHKHH", "HHKHHHKHH", "CCCCCCCCC", "..HHHHHHH", "HHHHKKKHH", "HH.....HH", ".HHHHHHH."],
    },
    // A cabinet that's learned to walk: screen face, two fists.
    heavy: {
      upright: true, paint: { U: VIOLET, u: "#5a3fd6", K: INK, C: CYAN, Y: YELLOW },
      rows: mirror([
        "...UUUUUU",
        "..UuuuuuU",
        "..UuKKKKK",
        ".UUuKCKCK",
        "UUUuKKKKK",
        "UYUuuuuuu",
        "UUUUUUUUU",
        ".UUUYUUUU",
        "..UUUKKKU",
        "..UUUUUUU",
        "..uu...uu",
      ]),
    },
    // A coin with a face, rolling at you.
    ferry: {
      upright: true, paint: { D: "#8a6d00", Y: YELLOW, y: "#d6bf00", K: INK },
      rows: mirror(["..DDDD", ".DYYYY", "DYYYyY", "DYKYYy", "DYYYYy", "DYYYyY", ".DYYYY", "..DDDD"]),
    },
    // A pixel arrow, point up.
    dart: {
      paint: { D: "#4a0a2c", P: PINK, W: "#ffe2f0" },
      rows: ["...D...", "..DPD..", ".DPPPD.", "DPPWPPD", "DDDPDDD", "..DPD..", "..DPD..", "..DDD.."],
    },
    // A spinning spark, four-pointed: it comes from behind you.
    chaser: {
      paint: { O: ORANGE, Y: YELLOW, W: WHITE },
      rows: mirror(["....Y", "....O", "...OO", ".OOOY", "YOOYW", ".OOOY", "...OO", "....O", "....Y"]),
    },
    // A cluster of corrupted pixels with a hot red core.
    mine: {
      upright: true, paint: { D: DUSK, H: PINK, C: CYAN, R: RED, K: INK },
      rows: ["..DD.CC..", ".DHHDCCD.", "DHCHKHHCD", "DCHKRKHHD", "DHHKRKCHD", "DHCHKHHCD", ".DHHCHHD.", "..DDHD..."],
    },
    // A loose cartridge, label up.
    hauler: {
      upright: true, paint: { D: "#2c3060", U: VIOLET, W: "#e8eaff", H: PINK, Y: YELLOW, K: INK },
      rows: mirror([
        "DDDDDDDDD",
        "DUUUUUUUU",
        "DUWWWWWWW",
        "DUWHHHHHH",
        "DUWHHHHHH",
        "DUWWWWWWW",
        "DUUUUUUUU",
        "DUUKKKKKK",
        "DDDKYKYKY",
      ]),
    },
    // A CRT in its steel bezel: the bezel is its armour.
    gunship: {
      upright: true,
      bare: "#5d6675",
      paint: { D: "#0b1020", S: "#9aa3b8", K: INK, G: GREEN, g: "#1fb860", W: "#c9ffe0" },
      rows: mirror([
        "DDDDDDDDD",
        "DSSSSSSSS",
        "DSKKKKKKK",
        "DSKGGGGGG",
        "DSKGWWWGg",
        "DSKGWgggg",
        "DSKGGggGG",
        "DSKKKKKKK",
        "DSSSSSSSS",
        ".DDDSSSDD",
        "....DDDD.",
      ]),
    },
    // A plasma orb, throbbing: it's not as soft as it looks.
    balloon: {
      upright: true, paint: { D: "#3a1f6b", V: VIOLET, H: PINK, W: WHITE },
      rows: mirror(["..DDDD", ".DVVVV", "DVVHHH", "DVHHWW", "DVHWWW", "DVHHWW", "DVVHHH", ".DVVVV", "..DDDD"]),
    },
    // MAINFRAME: a tall tower with a face, banks of lights down its flanks, and a cooling grille.
    flagship: {
      upright: true, paint: { D: "#1b1f3a", P: "#2a2f5c", S: "#9aa3b8", K: INK, R: RED, G: GREEN, Y: YELLOW, C: CYAN },
      rows: mirror([
        ".....DDDDDDD",
        "...DDSSSSSSS",
        "..DSPPPPPPPP",
        ".DSPPPPPPPPP",
        ".DSPKKKKKKKK",
        "DSPPKRRKKRRK",
        "DSPPKRRKKRRK",
        "DSPPKKKKKKKK",
        "DSPPKKCCCCKK",
        "DSPPPPKKKKPP",
        "DSGPPPPPPPPP",
        "DSYPPSPSPSPS",
        "DSGPPSPSPSPS",
        "DSRPPPPPPPPP",
        ".DSPSPSPSPSP",
        ".DSSSSSSSSSS",
        "..DDDDDDDDDD",
      ]),
    },
    // The rack, and a plug on its cable.
    carrier: { paint: { D: "#1b1f3a", S: "#7f89a8", K: INK, G: GREEN, R: RED, C: CYAN, P: "#2a2f5c" }, rows: rackRows() },
    boat: { paint: { D: "#1b1f3a", S: "#9aa3b8", P: "#4a4f86", K: "#2a2f5c", Y: YELLOW }, rows: plugRows() },
  },
  builders: "pixel techs",
  // Techs: a cyan hard hat over a pink fringe, dark blue overalls, violet boots.
  builder: { H: CYAN, D: "#12a9c4", S: "#f0b98a", K: INK, N: "#d9866a", B: PINK, T: "#2a2f6b", F: VIOLET },
  quotes: {
    wrecked: ["Player two has entered. Oh no.", "I just patched that!", "Hey! That's my high score!", "Who left the glitch on?", "That's going in the bug report!",
      "Not the final boss's chair!", "Game over for that line!", "Insert coin to fix it!", "Lag spike! That was you!", "Do you MIND? Respawning!"],
    miss: ["Missed me! Pixel perfect!", "Dodged! Frame by frame!", "Hitbox? What hitbox?", "That one's a near miss!", "Careful, I've got one life!", "Lucky me. Slow bolt."],
    mate: ["He was on a streak!", "No! Not Player Two!", "He had a ninety-nine combo!", "I'll take his shift. Eventually.", "That was my co-op buddy!", "Someone pass the controller!"],
    arrive: ["Tech support. Press start.", "Reporting for level one.", "Where's the bug? Oh. There.", "Ready, player two.", "Let's patch this place up."],
    done: ["Patched! No lag.", "Bug squashed. Level clear.", "Fixed. Mostly pixel perfect.", "Another stage cleared!", "Ship it. Before it glitches."],
    leave: ["Out of tokens. Bye!", "Insert coin next time.", "Save and quit!", "Respawn in a minute!", "High score, here I come."],
    tea: ["Ahh. Soda break. Pause.", "Pause. My thumbs hurt.", "Chips. The snacking kind.", "Extra life: a cuppa.", "One minute. Loading tea."],
  },
};
