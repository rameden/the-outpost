// Chapter 9: where outposts live and how to get one. Three stops (the star chart, the desktop app,
// a machine that stays on), then the install steps, which are the real ones (../install.ts), the
// same list the Promo page shows. The lede is the one line on the name: Outpost the app, an
// outpost the place. Held to docs/outposts.md and docs/remote-access.md.
// The desktop app's window and a second machine can't be reached from the demo outpost the
// pictures are taken in: those two stops show the nearest thing that can, and say so.
import type { Chapter } from "../shape.ts";

export const outposts: Chapter = {
  id: "outposts",
  title: "Outposts, and getting one",
  lede: "Outpost is the app. An outpost is one place it runs: its own folder, {crew}, memory and keys. One for work and one for home know nothing of each other.",
  stops: [
    {
      title: "The star chart",
      picture: { shot: "star-chart", alt: "The star chart of a demo machine: four outposts as planets round a sun, each with its name and whether it's running, and a button that enters the one that is open." },
      what: "`npm start` opens the star chart: every outpost on this machine, each a planet round a sun. Pick one to read about it, then launch it.",
      why: "One place to see them all and start one.",
      bullets: [
        "New outpost makes another, with a line on what it's for",
        "Each outpost can work as a GitHub account of its own",
      ],
      more: { text: "Outposts, in full", to: "outposts.md" },
    },
    {
      title: "The desktop app",
      picture: { shot: "chart-outpost", alt: "The star chart in a browser, with one outpost picked. A panel says what the outpost is for, where its folder is and that it runs on main, over a Launch button. The desktop app shows this page in a window of its own, and that window isn't pictured.", caption: "The same page, in a browser." },
      what: "On a Mac, Outpost installs as an app: the star chart in one window, and each outpost you launch in a window of its own.",
      why: "It opens from the Dock.",
      bullets: [
        "Closing a window leaves its outpost running",
        "Quitting warns first when a run is going",
      ],
      more: { text: "The desktop app, in full", to: "outposts.md#the-desktop-app" },
    },
    {
      title: "A box at home",
      picture: { shot: "devices", alt: "Settings, Devices and uploads, in a demo outpost. Other devices says only this machine can reach the outpost, beside a button that makes a sign-in link. A second machine isn't pictured.", caption: "Seen from the outpost's side." },
      what: "Outpost can live on a machine nobody sits at. One script keeps the star chart running there, and the chart starts its outposts again.",
      why: "Jobs and the night shift carry on with your laptop shut.",
      bullets: [
        "The desktop app reaches that machine's chart through its own SSH tunnel",
        "Nothing listens beyond that machine unless you say so",
      ],
      more: { text: "Remote access, in full", to: "remote-access.md" },
    },
  ],
  piece: "install",
};
