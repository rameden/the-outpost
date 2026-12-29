// Chapter 9. In outline: phase 4 of the rebuild writes it. The install steps are already the real
// ones (../install.ts), the same list the Promo page shows.
import type { Chapter } from "../shape.ts";

export const outposts: Chapter = {
  id: "outposts",
  title: "Outposts, and getting one",
  lede: "Outpost is the app. An outpost is one place it runs: its own folder, {crew}, memory and keys. One for work and one for home know nothing of each other.",
  stops: [],
  outline: [
    { title: "The star chart", line: "Where the app opens. Each outpost is a planet: pick one and launch it." },
    { title: "The desktop app", line: "On a Mac, an app in your Dock, with a window for each outpost." },
    { title: "A box at home", line: "The whole chart on a machine that stays on, opened from your laptop." },
  ],
  piece: "install",
};
