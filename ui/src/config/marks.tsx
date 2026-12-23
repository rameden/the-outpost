// The crew's pictures: a mark for each of the camp's own seven, and for Velocity's crew member (the
// Outrider, with the crew only while Velocity is on), under each theme pack the camp comes with
// (src/shared/packs.ts), in the order the packs are listed there. A mark is a line drawing in a
// 24-unit box, as the films draw them: no fill, a 2.2 stroke with round ends and corners, in the
// member's colour (the stylesheet's .avatar-mark, .orb-mark and .sys-mark say so). It is the picture
// in their ring wherever the crew is shown (components/CrewPicture.tsx) and the mark on their planet
// in Orbit and the camp at rest. A pack of your own has no drawings, and nor does anyone you add:
// they keep their emoji, unless it is one EMOJI_MARKS has a drawing for.

import type { ReactNode } from "react";

export const PACK_MARKS: Record<string, Record<string, ReactNode>> = {
  // Guild: a compass, and the five Orbit has always drawn: bow, quill, hammer, shield and wand; the
  // Surveyor's set square; the Outrider is a horse's head.
  guild: {
    quartermaster: <><circle cx="12" cy="12" r="8.8" /><path d="M15.9 8.1 L13.6 13.6 L8.1 15.9 L10.4 10.4 Z" /></>,
    scout: <><path d="M7 3.5 C16.5 6.5 16.5 17.5 7 20.5" /><path d="M7 3.5 V20.5" /><path d="M2.5 12 H20.5 M17.5 9 L20.5 12 L17.5 15" /></>,
    scribe: <><path d="M20 4 C12 4.5 7 9 6 17 C13.5 16.5 19 12 20 4 Z" /><path d="M3.8 20.2 L13 11" /></>,
    artificer: <g transform="rotate(40 12 12)"><rect x="5.5" y="3.5" width="13" height="6.5" rx="1.5" /><path d="M12 10 V21.5" /></g>,
    warden: <><path d="M12 3 L19.5 6 V11.5 C19.5 16.2 16.4 19.4 12 21 C7.6 19.4 4.5 16.2 4.5 11.5 V6 Z" /><path d="M8.8 11.9 L11.2 14.3 L15.4 9.9" /></>,
    wizard: <><path d="M4 20 L14.5 9.5" /><path d="M17.5 3 V8 M15 5.5 H20" /><path d="M19.5 11.5 V13.5 M18.5 12.5 H20.5" /></>,
    surveyor: <><path d="M2.8 2.4 V21.4 H21.8 Z" /><path d="M7 12 V17.2 H12.2 Z" /></>,
    outrider: <><path d="M7.6 20.8 C8.4 18 9.4 16 9 14.2 L5.4 14.4 C3.8 14.4 3 13 3.6 11.6 L5.2 9.2 C6.4 7.2 8 5.6 9.8 4.8 L11 2.6 L12.6 4.6 C16.6 5 19.2 8.6 19.2 13.6 C19.2 16.4 18.6 18.8 18 20.8 Z" /><path d="M10.2 8.6 V8.8" /></>,
  },
  // Starship: rocket, telescope, dish, spanner, a chief's stripes, saucer, the Chief
  // Engineer's atom; the Outrider at the console's sliders.
  starship: {
    quartermaster: <g transform="rotate(45 12 12)"><path d="M12 2.4 C15.6 5.4 16.6 10.2 15.4 15.3 H8.6 C7.4 10.2 8.4 5.4 12 2.4 Z" /><path d="M8.4 9.4 L4.6 14 V18.6 L8.7 14.8 M15.6 9.4 L19.4 14 V18.6 L15.3 14.8" /><path d="M12 18.2 V21.6" /></g>,
    scout: <><g transform="rotate(-28 12 9)"><path d="M3.5 7.3 L20.5 5.4 V12.6 L3.5 10.7 Z" /></g><path d="M12 12.6 L8 21.2 M12 12.6 L16 21.2" /></>,
    scribe: <><g transform="rotate(38 12 11)"><path d="M4.5 9 A7.5 7.5 0 0 0 19.5 9 Z" /><path d="M12 9 V4" /></g><path d="M9.6 16.4 L8.2 21.2 M9.6 16.4 L14.4 21.2 M5.8 21.2 H16.8" /></>,
    artificer: <g transform="rotate(45 12 12)"><path d="M8.8 3.2 A4.2 4.2 0 1 0 15.2 3.2" /><path d="M12 10.2 V17.2" /><circle cx="12" cy="19.4" r="2.2" /></g>,
    warden: <><path d="M12 3 L19.5 6 V11.5 C19.5 16.2 16.4 19.4 12 21 C7.6 19.4 4.5 16.2 4.5 11.5 V6 Z" /><path d="M8.4 10.8 L12 7.6 L15.6 10.8 M8.4 15.4 L12 12.2 L15.6 15.4" /></>,
    wizard: <><ellipse cx="12" cy="13.2" rx="9.4" ry="3.4" /><path d="M7.6 10.4 C7.6 4.4 16.4 4.4 16.4 10.4" /><path d="M7.6 18.8 L6.8 21.2 M12 19.4 V21.6 M16.4 18.8 L17.2 21.2" /></>,
    surveyor: <><ellipse cx="12" cy="12" rx="9.8" ry="4" transform="rotate(55 12 12)" /><ellipse cx="12" cy="12" rx="9.8" ry="4" transform="rotate(-55 12 12)" /><path d="M12 11.9 V12.1" /></>,
    outrider: <><path d="M6 3.6 V12.6 M6 16.6 V20.4 M12 3.6 V6.4 M12 10.4 V20.4 M18 3.6 V10.2 M18 14.2 V20.4" /><rect x="3.8" y="12.6" width="4.4" height="4" rx="1.2" /><rect x="9.8" y="6.4" width="4.4" height="4" rx="1.2" /><rect x="15.8" y="10.2" width="4.4" height="4" rx="1.2" /></>,
  },
  // Newsroom: the paper, magnifying glass, nib, printer, ticked box, bolt, the Ombudsman's
  // scales; the Anchor's microphone, on air.
  newsroom: {
    quartermaster: <><rect x="3.5" y="4.5" width="17" height="15" rx="1.8" /><path d="M7.2 9 H16.8 M7.2 12.6 H16.8 M7.2 16 H12.6" /></>,
    scout: <><circle cx="10.5" cy="10.5" r="6.6" /><path d="M15.4 15.4 L20.6 20.6" /></>,
    scribe: <><path d="M12 21 L7 12.2 L9.4 3.8 H14.6 L17 12.2 Z" /><path d="M12 21 V12.6" /></>,
    artificer: <><path d="M7 9 V3.6 H17 V9" /><path d="M7 17 H5.2 A1.7 1.7 0 0 1 3.5 15.3 V10.7 A1.7 1.7 0 0 1 5.2 9 H18.8 A1.7 1.7 0 0 1 20.5 10.7 V15.3 A1.7 1.7 0 0 1 18.8 17 H17" /><path d="M7 13.6 H17 V20.4 H7 Z" /></>,
    warden: <><rect x="3.6" y="3.6" width="16.8" height="16.8" rx="3.6" /><path d="M8 12.3 L10.9 15.2 L16.2 9.2" /></>,
    wizard: <path d="M13.6 2.8 L5.4 13.4 H11.4 L10.4 21.2 L18.6 10.6 H12.6 Z" />,
    surveyor: <><path d="M12 3 V20.6 M7.6 20.6 H16.4" /><path d="M4.4 6.4 H19.6" /><path d="M2.4 13 L4.4 6.4 L6.4 13 A2 2 0 0 1 2.4 13 Z M17.6 13 L19.6 6.4 L21.6 13 A2 2 0 0 1 17.6 13 Z" /></>,
    outrider: <><rect x="9" y="2.8" width="6" height="10.4" rx="3" /><path d="M12 13.2 V20.4 M8.2 20.4 H15.8" /><path d="M6 4.6 C4.4 6.6 4.4 9.8 6 11.8 M18 4.6 C19.6 6.6 19.6 9.8 18 11.8" /></>,
  },
  // Studio: clapperboard, map pin, page, hammer across a spanner, clipboard, cartwheel, the Script
  // Doctor's stethoscope; the Camera Operator's camera, with its two reels.
  studio: {
    quartermaster: <><rect x="3.5" y="10.6" width="17" height="10" rx="1.6" /><path d="M3.6 10.4 L3.9 7 L19.4 3 L20.3 6 Z" /></>,
    scout: <><path d="M12 21.4 C7.6 16.4 5.4 13.2 5.4 9.8 A6.6 6.6 0 0 1 18.6 9.8 C18.6 13.2 16.4 16.4 12 21.4 Z" /><circle cx="12" cy="9.8" r="2.2" /></>,
    scribe: <><path d="M6 3.5 H14.2 L18.5 7.8 V20.5 H6 Z" /><path d="M14.2 3.5 V7.8 H18.5" /><path d="M9.2 12.4 H15.2 M9.2 16.2 H15.2" /></>,
    artificer: <><g transform="rotate(45 12 12)"><rect x="7.6" y="2.4" width="8.8" height="4.6" rx="1.2" /><path d="M12 7 V21.6" /></g><g transform="rotate(-45 12 12)"><path d="M9.2 2.6 A3.7 3.7 0 1 0 14.8 2.6" /><path d="M12 8.7 V21.6" /></g></>,
    warden: <><path d="M9 5 H6.7 A1.7 1.7 0 0 0 5 6.7 V19.3 A1.7 1.7 0 0 0 6.7 21 H17.3 A1.7 1.7 0 0 0 19 19.3 V6.7 A1.7 1.7 0 0 0 17.3 5 H15" /><rect x="9" y="3" width="6" height="4" rx="1.2" /><path d="M9 12 H15 M9 16 H13" /></>,
    wizard: <g transform="rotate(24 12 12)"><circle cx="12" cy="5" r="2.2" /><path d="M12 8.2 V14.4" /><path d="M5.2 6.4 L12 10 L18.8 6.4" /><path d="M6.6 20.8 L12 14.4 L17.4 20.8" /></g>,
    surveyor: <><path d="M6.6 3 V8.4 A4.6 4.6 0 0 0 15.8 8.4 V3" /><path d="M11.2 13 V17 A3.5 3.5 0 0 0 18.2 17 V15.8" /><circle cx="18.2" cy="13.4" r="2.4" /></>,
    outrider: <><circle cx="6.8" cy="7" r="3" /><circle cx="12.8" cy="7" r="3" /><rect x="3.4" y="10.4" width="12.4" height="8.4" rx="1.6" /><path d="M15.8 13 L20.6 10.6 V18.6 L15.8 16.2" /></>,
  },
  // Lab: test tube, microscope, notebook, gear, glasses, flask, mortarboard; the Lab Assistant's coat.
  lab: {
    quartermaster: <g transform="rotate(35 12 12)"><path d="M8.4 2.8 H15.6" /><path d="M9.4 2.8 V17.4 A2.6 2.6 0 0 0 14.6 17.4 V2.8" /><path d="M9.4 11.6 H14.6" /></g>,
    scout: <><g transform="rotate(-28 11.5 8)"><rect x="9.3" y="2.8" width="4.4" height="9.4" rx="1.2" /></g><path d="M14.6 7 C19.4 9.6 19.2 17.4 13.6 20.4" /><path d="M5.4 20.4 H18.6" /><path d="M6.4 15.6 H12.4" /></>,
    scribe: <><rect x="6" y="3.5" width="13.5" height="17" rx="1.8" /><path d="M3.8 7.6 H7.6 M3.8 12 H7.6 M3.8 16.4 H7.6" /><path d="M11.4 8.4 H15.6" /></>,
    artificer: <><path d="M10 5.6 L10.2 2.9 L13.8 2.9 L14 5.6 L16.6 7.1 L19 5.9 L20.8 9 L18.5 10.5 L18.5 13.5 L20.8 15 L19 18.1 L16.6 16.9 L14 18.4 L13.8 21.1 L10.2 21.1 L10 18.4 L7.4 16.9 L5 18.1 L3.2 15 L5.5 13.5 L5.5 10.5 L3.2 9 L5 5.9 L7.4 7.1 Z" /><circle cx="12" cy="12" r="2.6" /></>,
    warden: <><circle cx="7.2" cy="13.4" r="3.9" /><circle cx="16.8" cy="13.4" r="3.9" /><path d="M11.1 13 Q12 12 12.9 13" /><path d="M3.4 12.4 L4.6 6.6 M20.6 12.4 L19.4 6.6" /></>,
    wizard: <><path d="M9 3 H15" /><path d="M10 3 V9.2 L4.6 18.6 A1.4 1.4 0 0 0 5.8 20.8 H18.2 A1.4 1.4 0 0 0 19.4 18.6 L14 9.2 V3" /><path d="M7.6 15.2 H16.4" /></>,
    surveyor: <><path d="M12 4 L21.6 8.8 L12 13.6 L2.4 8.8 Z" /><path d="M6.6 11.4 V16.2 C6.6 17.8 9 19.4 12 19.4 C15 19.4 17.4 17.8 17.4 16.2 V11.4" /><path d="M21.6 8.8 V14.6" /></>,
    outrider: <><path d="M8.6 3.4 L4.6 5.4 L3.2 14.4 H6.2 L6.6 10 V20.6 H17.4 V10 L17.8 14.4 H20.8 L19.4 5.4 L15.4 3.4" /><path d="M8.6 3.4 L12 10.2 L15.4 3.4 M12 10.2 V20.6" /></>,
  },
  // Pirate: the flag, spyglass, scroll, loop of rope, anchor, firecracker, the Carpenter's saw;
  // the Helmsman's wheel.
  pirate: {
    quartermaster: <><path d="M5 3 V21.4" /><path d="M5 4.6 C9 2.6 12.5 7 19.6 4.6 V14 C12.5 16.4 9 12 5 14" /><path d="M10.2 7.4 L14 11.2 M14 7.4 L10.2 11.2" /></>,
    scout: <g transform="rotate(-40 12 12)"><path d="M2.6 10.4 H9.6 V13.6 H2.6 Z" /><path d="M9.6 9.2 H15.6 V14.8 H9.6 Z" /><path d="M15.6 8 H21.4 V16 H15.6 Z" /></g>,
    scribe: <><path d="M8 16.4 V3.6 H19 A2 2 0 0 1 19 7.6 H17.4 V20.4 H6.2 A2 2 0 0 1 6.2 16.4 H13.6" /><path d="M11 8.4 H14.4 M11 12.2 H14.4" /></>,
    artificer: <path d="M2.6 17.6 C9 17.6 16.4 14 16.4 8.6 A4.4 4.4 0 0 0 7.6 8.6 C7.6 14 15 17.6 21.4 17.6" />,
    warden: <><circle cx="12" cy="4.8" r="2.1" /><path d="M12 6.9 V21" /><path d="M8.2 10.6 H15.8" /><path d="M4.6 13.6 C4.6 18 7.8 21 12 21 C16.2 21 19.4 18 19.4 13.6" /></>,
    wizard: <><g transform="rotate(35 12 13)"><rect x="8.4" y="8" width="7.2" height="13" rx="1.6" /><path d="M8.4 12.4 H15.6 M8.4 16.6 H15.6" /><path d="M12 8 V5.6" /></g><path d="M16.6 4.4 V3 M18.8 7.2 H20.2 M18.2 5.2 L19.2 4.2" /></>,
    surveyor: <g transform="rotate(-24 12 12)"><path d="M2 11.4 L14 8 V15.6 L12.2 13.8 L10.4 15.4 L8.6 13.6 L6.8 14.8 L5 13.2 Z" /><rect x="14" y="6.6" width="7.4" height="10.4" rx="2.4" /><path d="M17.7 10.6 V13" /></g>,
    outrider: <><circle cx="12" cy="12" r="6" /><path d="M12 2.2 V21.8 M2.2 12 H21.8 M5.1 5.1 L18.9 18.9 M18.9 5.1 L5.1 18.9" /></>,
  },
  // Winter: the hat, reindeer, ticked list, teddy bear, guard in a tall hat, sleigh, Mrs Claus's
  // gingerbread; the Elf's boot, its toe curled up to a bell.
  winter: {
    quartermaster: <><rect x="3.4" y="16.4" width="15.2" height="4.2" rx="2.1" /><path d="M5.6 16.4 C6.4 8.6 10.6 3.6 15.4 4.8 C18 5.5 19.4 8 19.6 10.6" /><path d="M16.4 16.4 C16.4 12.4 15.4 9.4 13.4 7.6" /><circle cx="19.6" cy="13.2" r="1.9" /></>,
    scout: <><path d="M8.4 11.6 H15.6 C15.6 16.6 14.2 20.6 12 20.6 C9.8 20.6 8.4 16.6 8.4 11.6 Z" /><path d="M9.6 11.4 C7.2 9.6 6.2 6.6 6.6 3 M7 8 L3.6 6.8" /><path d="M14.4 11.4 C16.8 9.6 17.8 6.6 17.4 3 M17 8 L20.4 6.8" /><path d="M12 17.2 V17.6" /></>,
    scribe: <><path d="M3.6 7.6 L5.6 9.6 L8.8 6 M12.4 8 H20.4" /><path d="M3.6 15.6 L5.6 17.6 L8.8 14 M12.4 16 H20.4" /></>,
    artificer: <><circle cx="12" cy="13.6" r="6.8" /><path d="M6.2 10 A3 3 0 1 1 9.4 7.3" /><path d="M14.6 7.3 A3 3 0 1 1 17.8 10" /><path d="M9.6 12.4 V12.6 M14.4 12.4 V12.6" /><path d="M10.8 15.8 L12 16.8 L13.2 15.8" /></>,
    warden: <><path d="M7.2 10.4 V7.4 A4.8 4.8 0 0 1 16.8 7.4 V10.4 Z" /><path d="M8.6 10.4 V12.8 A3.4 3.4 0 0 0 15.4 12.8 V10.4" /><path d="M4.8 21.4 A7.2 3.4 0 0 1 19.2 21.4" /></>,
    wizard: <><path d="M4.2 8.4 C2.4 13 3.4 19.8 8 19.8 H20.8" /><path d="M7.6 11.8 H19.8 V7.2" /><path d="M10.6 11.8 V19.8 M17 11.8 V19.8" /></>,
    surveyor: <><circle cx="12" cy="6" r="3.4" /><path d="M9 10.4 H5.6 A2 2 0 0 0 5.6 14.4 H8.6 L7 19 A2 2 0 0 0 10.6 20.6 L12 17.6 L13.4 20.6 A2 2 0 0 0 17 19 L15.4 14.4 H18.4 A2 2 0 0 0 18.4 10.4 H15" /></>,
    outrider: <><path d="M6.4 3.4 L7.7 5.4 L9 3.4 L10.3 5.4 L11.6 3.4" /><path d="M6.4 3.4 V17.4 C6.4 19.4 7.6 20.6 9.6 20.6 H14.6 C18.6 20.6 21.4 16.4 20.6 10.2 C20 13.6 18.8 15.6 16.6 16 C13.8 16.4 11.6 15.2 11.6 13 V3.4" /><circle cx="19.2" cy="7.8" r="1.5" /></>,
  },
  // Halloween: high collar, bat, ghost, the monster, headstone, cat, the Butler's key; the
  // Poltergeist's candle.
  halloween: {
    quartermaster: <><circle cx="12" cy="8.6" r="3.5" /><path d="M9.2 12.4 L4.2 4.4 L5 15 L12 21.2 L19 15 L19.8 4.4 L14.8 12.4" /></>,
    scout: <path d="M12 9.6 L10.6 6.6 L9.6 9.6 C6.6 7 3.6 7.6 2 10 C4.4 10.6 5.4 12.6 5.4 14.6 C7.4 13.6 9 14.6 9.6 16.2 C10.6 15.4 11.6 16 12 17.6 C12.4 16 13.4 15.4 14.4 16.2 C15 14.6 16.6 13.6 18.6 14.6 C18.6 12.6 19.6 10.6 22 10 C20.4 7.6 17.4 7 14.4 9.6 L13.4 6.6 Z" />,
    scribe: <><path d="M5 20.6 V10.4 A7 7 0 0 1 19 10.4 V20.6 L16.7 18.4 L14.3 20.6 L12 18.4 L9.7 20.6 L7.3 18.4 Z" /><path d="M9.6 10.6 V11.2 M14.4 10.6 V11.2" /></>,
    artificer: <><path d="M7 5 H17 V16 A3 3 0 0 1 14 19 H10 A3 3 0 0 1 7 16 Z" /><path d="M3.8 12.8 H7 M17 12.8 H20.2" /><path d="M9.8 10.4 V10.6 M14.2 10.4 V10.6" /><path d="M10 14.8 H14" /></>,
    warden: <><path d="M6.4 20.4 V9.6 A5.6 5.6 0 0 1 17.6 9.6 V20.4" /><path d="M3.6 20.4 H20.4" /><path d="M12 8.6 V14.6 M9.8 10.8 H14.2" /></>,
    wizard: <><path d="M5 4.4 L9 7.8 C10.8 7.2 13.2 7.2 15 7.8 L19 4.4 V13 C19 17.6 15.8 20.6 12 20.6 C8.2 20.6 5 17.6 5 13 Z" /><path d="M9.4 12.6 V13 M14.6 12.6 V13" /><path d="M11 16 L12 17 L13 16" /></>,
    surveyor: <g transform="rotate(45 12 12)"><circle cx="12" cy="5.4" r="3.8" /><path d="M12 9.2 V22" /><path d="M12 17.4 H15.6 M12 21.4 H14.8" /></g>,
    outrider: <><path d="M12 2.6 C14 4.8 14.4 6.4 12 8.4 C9.6 6.4 10 4.8 12 2.6 Z" /><path d="M8 20.8 V10.6 H16 V20.8" /><path d="M11 10.6 V13.8" /><path d="M5.2 20.8 H18.8" /></>,
  },
  // New Year: two glasses meeting, herald's trumpet, microphone, rocket bursting, hourglass, bell,
  // the Sommelier's bottle; the DJ's headphones.
  newyear: {
    quartermaster: <><g transform="translate(7.6 12.4) rotate(14)"><path d="M-2.6 -8 H2.6 L2 -0.6 A2 2 0 0 1 -2 -0.6 Z" /><path d="M0 1.4 V7.6 M-2.4 7.6 H2.4" /></g><g transform="translate(16.4 12.4) rotate(-14)"><path d="M-2.6 -8 H2.6 L2 -0.6 A2 2 0 0 1 -2 -0.6 Z" /><path d="M0 1.4 V7.6 M-2.4 7.6 H2.4" /></g></>,
    scout: <g transform="rotate(-18 12 12)"><path d="M3.2 12 H14.6" /><path d="M14.6 12 C17.4 11.6 19.4 9.8 20.6 7 V17 C19.4 14.2 17.4 12.4 14.6 12 Z" /><path d="M6.4 12 V18.6 L8.9 16.8 L11.4 18.6 V12" /></g>,
    scribe: <><rect x="8.4" y="2.8" width="7.2" height="11.6" rx="3.6" /><path d="M5 11.4 A7 7 0 0 0 19 11.4" /><path d="M12 18.4 V21.2 M8.6 21.2 H15.4" /></>,
    artificer: <><path d="M14 5.8 V2.8 M17.2 9 H20.4 M14 12.2 V15.2 M10.8 9 H7.8 M16.3 6.7 L18.4 4.6 M16.3 11.3 L18.4 13.4 M11.7 6.7 L9.6 4.6" /><path d="M11.4 11.6 C8 14.6 5.6 17.6 4 21.2" /></>,
    warden: <><path d="M6.4 3.4 H17.6 M6.4 20.6 H17.6" /><path d="M7.6 3.4 C7.6 9 12 10 12 12 C12 14 7.6 15 7.6 20.6" /><path d="M16.4 3.4 C16.4 9 12 10 12 12 C12 14 16.4 15 16.4 20.6" /></>,
    wizard: <><path d="M4.8 17 C6.8 15.2 7 13 7 10.4 A5 5 0 0 1 17 10.4 C17 13 17.2 15.2 19.2 17 Z" /><path d="M10.4 20 A1.7 1.7 0 0 0 13.6 20" /><path d="M12 3 V5.4" /></>,
    surveyor: <g transform="rotate(18 12 12)"><path d="M10.4 2.4 H13.6 V7.6 C13.6 10 16.2 10.4 16.2 13.6 V20 A1.6 1.6 0 0 1 14.6 21.6 H9.4 A1.6 1.6 0 0 1 7.8 20 V13.6 C7.8 10.4 10.4 10 10.4 7.6 Z" /><path d="M7.8 15.6 H16.2" /></g>,
    outrider: <><path d="M4.4 14 V12 A7.6 7.6 0 0 1 19.6 12 V14" /><rect x="3" y="13.2" width="4.6" height="7.2" rx="1.8" /><rect x="16.4" y="13.2" width="4.6" height="7.2" rx="1.8" /></>,
  },
  // Spring: tulip, bee, bird, plant in its pot, trowel, kite, the Pruner's shears; the Hare, ears up.
  spring: {
    quartermaster: <><path d="M7.4 4.6 L9.8 7.2 L12 4 L14.2 7.2 L16.6 4.6 V9.2 A4.6 4.6 0 0 1 7.4 9.2 Z" /><path d="M12 13.8 V21.4" /><path d="M12 19.6 C9 19.6 7 17.8 6.4 15.2 C9.4 15.2 11.4 16.8 12 19.6" /></>,
    scout: <><ellipse cx="12" cy="14.6" rx="7.2" ry="5" /><path d="M9.8 10 V19.2 M14.2 10 V19.2" /><path d="M9.6 9.6 C7 3.6 13 3 12 9.4 M12.6 9.4 C13 4 18.6 4.6 15.4 10.2" /></>,
    scribe: <><path d="M6.8 10 L3 8.8 L7 7.4 A4.2 4.2 0 0 1 14.6 7.6 L21 16.5 H12.5 A5.7 5.7 0 0 1 6.8 10.8 Z" /><path d="M10.6 8.2 V8.3" /><path d="M12 16.5 V20.6 M15 16.5 V20.6" /></>,
    artificer: <><path d="M6.4 13 H17.6 L16.2 20.6 H7.8 Z" /><path d="M12 13 V8.4" /><path d="M12 9.6 C12 6.2 9.6 4.2 6.4 4.2 C6.4 7.6 8.6 9.6 12 9.6 M12 8 C12 5 14.6 3.4 17.6 3.4 C17.6 6.4 15.4 8 12 8" /></>,
    warden: <g transform="rotate(30 12 12)"><path d="M12 21.4 C8.4 18 7.8 14.2 8.4 11.2 H15.6 C16.2 14.2 15.6 18 12 21.4 Z" /><path d="M12 11.2 V7.8" /><rect x="10" y="2.8" width="4" height="5" rx="1.4" /></g>,
    wizard: <><g transform="rotate(18 12 10)"><path d="M12 2.6 L18.2 9.6 L12 16.8 L5.8 9.6 Z" /><path d="M12 2.6 V16.8 M5.8 9.6 H18.2" /></g><path d="M9.8 16.6 C8 18.2 11.4 19.4 9 21.6" /></>,
    surveyor: <><circle cx="6.8" cy="18" r="2.8" /><circle cx="17.2" cy="18" r="2.8" /><path d="M8.4 15.7 L17.4 3 M15.6 15.7 L6.6 3" /></>,
    outrider: <><path d="M9.6 10 C7.8 6 8 2.6 9.6 2.6 C11.2 2.6 11.4 6 11 9.6 M14.4 10 C16.2 6 16 2.6 14.4 2.6 C12.8 2.6 12.6 6 13 9.6" /><circle cx="12" cy="15.4" r="5.6" /><path d="M10 14.6 V14.8 M14 14.6 V14.8" /><path d="M11.2 17.4 L12 18.2 L12.8 17.4" /></>,
  },
  // Autumn: ear of wheat, acorn, open book, apple, owl, leaf, the Old Oak; the Sheepdog,
  // ears down.
  autumn: {
    quartermaster: <><path d="M12 21.4 V8.2" /><path d="M12 8.2 C10.2 6.6 10.2 4.4 12 2.6 C13.8 4.4 13.8 6.6 12 8.2 Z" /><path d="M12 12.8 C9.4 12.8 7.8 11.2 7.4 8.6 C10 8.6 11.6 10.2 12 12.8 C12.4 10.2 14 8.6 16.6 8.6 C16.2 11.2 14.6 12.8 12 12.8" /><path d="M12 17.4 C9.4 17.4 7.8 15.8 7.4 13.2 C10 13.2 11.6 14.8 12 17.4 C12.4 14.8 14 13.2 16.6 13.2 C16.2 15.8 14.6 17.4 12 17.4" /></>,
    scout: <><path d="M5.4 10.2 C5.4 6.6 8.4 5 12 5 C15.6 5 18.6 6.6 18.6 10.2 Z" /><path d="M7 10.2 C7 16 9.4 19.4 12 21 C14.6 19.4 17 16 17 10.2" /><path d="M12 5 V2.8" /></>,
    scribe: <><path d="M12 6.6 C10 4.8 6.6 4.6 3.6 5 V18.6 C6.6 18.2 10 18.4 12 20.2 C14 18.4 17.4 18.2 20.4 18.6 V5 C17.4 4.6 14 4.8 12 6.6 Z" /><path d="M12 6.6 V20.2" /></>,
    artificer: <><path d="M12 8 C10.4 6 5 6.2 5 12 C5 17 8.6 21 12 19.6 C15.4 21 19 17 19 12 C19 6.2 13.6 6 12 8 Z" /><path d="M12 8 C12 6 12.6 4.4 14.2 3" /></>,
    warden: <><path d="M5 4.4 C7 6 9.6 6.6 12 6.6 C14.4 6.6 17 6 19 4.4 V14 A7 7 0 0 1 5 14 Z" /><circle cx="8.9" cy="11.4" r="2.3" /><circle cx="15.1" cy="11.4" r="2.3" /><path d="M12 14 V16" /></>,
    wizard: <><path d="M5.4 18.6 C3.6 10 10 4 20.2 3.8 C20 14 14 20.4 5.4 18.6 Z" /><path d="M3.6 20.4 L13.6 10.4" /></>,
    surveyor: <><path d="M8.6 14.4 A4.5 4.5 0 0 1 6.4 6.6 A5.8 5.8 0 0 1 17.6 6.6 A4.5 4.5 0 0 1 15.4 14.4 Z" /><path d="M12 10.6 V21.2 M8.4 21.2 H15.6" /></>,
    outrider: <><path d="M7.4 6.4 C9 4.4 15 4.4 16.6 6.4 C18 8.4 17.8 13 17 15.4 C16 18.8 14 20.6 12 20.6 C10 20.6 8 18.8 7 15.4 C6.2 13 6 8.4 7.4 6.4 Z" /><path d="M7.4 6.4 C5 5.6 3 7 3.4 10.4 C3.8 13 5 14.4 6.6 14 M16.6 6.4 C19 5.6 21 7 20.6 10.4 C20.2 13 19 14.4 17.4 14" /><path d="M10 10.8 V11 M14 10.8 V11" /><path d="M11 15.4 H13 L12 16.6 Z" /></>,
  },
  // Retro Arcade: joystick, stopwatch, trophy, spanner, chequered flag, controller, the Final Boss's
  // crown; Turbo's race car.
  arcade: {
    quartermaster: <><rect x="4" y="15.4" width="16" height="5.2" rx="1.6" /><path d="M12 15.4 V9" /><circle cx="12" cy="6" r="3" /></>,
    scout: <><circle cx="12" cy="13.4" r="7.4" /><path d="M12 6 V3 M9.6 3 H14.4" /><path d="M12 13.4 L15.2 10.2" /></>,
    scribe: <><path d="M7.4 3.6 H16.6 V8.6 A4.6 4.6 0 0 1 7.4 8.6 Z" /><path d="M7.4 5.4 H4.4 C4.4 8.4 5.6 9.8 7.8 10.2 M16.6 5.4 H19.6 C19.6 8.4 18.4 9.8 16.2 10.2" /><path d="M12 13.2 V20.4 M8 20.4 H16" /></>,
    artificer: <g transform="rotate(45 12 12)"><path d="M8.8 3.2 A4.2 4.2 0 1 0 15.2 3.2" /><path d="M12 10.2 V17.2" /><circle cx="12" cy="19.4" r="2.2" /></g>,
    warden: <><path d="M5 3 V21.4" /><path d="M5 4.4 H19.4 V13.6 H5" /><path d="M12.2 4.4 V13.6 M5 9 H19.4" /></>,
    wizard: <><rect x="2.6" y="7" width="18.8" height="10.6" rx="5.3" /><path d="M7.6 10.2 V14.4 M5.5 12.3 H9.7" /><path d="M15 13.6 V13.7 M17.8 11 V11.1" /></>,
    surveyor: <><path d="M3.4 7.2 L8 12.4 L12 5 L16 12.4 L20.6 7.2 L19 19 H5 Z" /><path d="M5.6 15.4 H18.4" /></>,
    outrider: <><circle cx="6.6" cy="16.2" r="2.8" /><circle cx="17.4" cy="16.2" r="2.8" /><path d="M3.8 16.2 H2.6 V12.2 L10 10.6 L12.4 8.6 L14 11.2 L21.4 13.6 V16.2 H20.2 M14.6 16.2 H9.4" /><path d="M2.6 12.2 V8.4 M1.6 8.4 H5" /></>,
  },
};

// A drawing for an emoji, for whoever has no mark of their own: a member you added, or one of the
// eight under a pack of yours. If their emoji is one of these it is drawn in the same line, in their
// colour; any other emoji is shown as it is. Keyed by the emoji without its variation selector
// (written as its code, so none can slip in unseen).
export const EMOJI_MARKS: Record<string, ReactNode> = {
  // 🎨 the palette is drawn as a designer's pair of compasses: the hinge, the two legs and the arc they draw.
  "\u{1F3A8}": <><circle cx="12" cy="5" r="2" /><path d="M11 6.8 L6.4 20.6 M13 6.8 L17.6 20.6" /><path d="M5.6 15.4 C9.4 17.6 14.6 17.6 18.4 15.4" /></>,
  // 🖌️ a paintbrush: the handle, the band and the tip.
  "\u{1F58C}": <g transform="rotate(40 12 12)"><path d="M12 2.4 V10.6" /><rect x="9.3" y="10.6" width="5.4" height="3.6" rx="1" /><path d="M9.3 14.2 C9.3 17.8 10.6 20 12 21.8 C13.4 20 14.7 17.8 14.7 14.2" /></g>,
  // 🖍️ a crayon, with its wrapper.
  "\u{1F58D}": <g transform="rotate(40 12 12)"><path d="M9 2.6 H15 V15.4 L12 21.6 L9 15.4 Z" /><path d="M9 6.6 H15 M9 11.8 H15" /></g>,
  // 🪵 a log, cut end towards you.
  "\u{1FAB5}": <g transform="rotate(-18 12 12)"><ellipse cx="6.6" cy="12" rx="3.2" ry="5.4" /><path d="M6.6 6.6 H17.4 A3.2 5.4 0 0 1 17.4 17.4 H6.6" /><path d="M6.6 11 V13" /><path d="M11.6 10.4 H15.4" /></g>,
};
