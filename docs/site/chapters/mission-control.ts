// Chapter 3: the page you work in. Three stops: the conversation and its plan; the file viewer,
// the terminal and the browser; the ⌘K palette. Each line is held to docs/how-it-works.md ("The
// page", "The browser") and the code it names.
import type { Chapter } from "../shape.ts";

export const missionControl: Chapter = {
  id: "mission-control",
  title: "{Hq}",
  lede: "Each outpost opens in a window of its own, in the desktop app or a browser tab. This is where you'll spend your time.",
  stops: [
    {
      title: "The conversation and its plan",
      picture: { shot: "conversation", alt: "A finished conversation in a demo outpost. Its plan is drawn as a trail of three waypoints, each one done, with the same three steps listed under it. The sidebar lists the conversation." },
      what: "Conversations are filed under projects, and each keeps its plan: who took each step and how it stands, filled in as the {crew} works.",
      why: "You ask, watch and answer in one place, so a run is never somewhere else.",
      bullets: [
        "While a run works, queue your next message or steer the run with it",
        "Stop a run, and resume it later",
        "Edit an earlier message and it's sent in a copy; the original stays",
      ],
      more: { text: "The page, in full", to: "how-it-works.md#the-page" },
    },
    {
      title: "Files, a terminal and a browser",
      picture: { shot: "workbench", alt: "The doc from the run open in the file viewer over a demo outpost, a comparison table in it. Behind the viewer a terminal is open along the bottom of the window." },
      what: "The work sits beside the talk: a file the {crew} wrote opens in a viewer, a terminal runs along the bottom, and a real browser opens when a page needs checking.",
      why: "Look at what was made, and try it, without leaving the conversation.",
      bullets: [
        "While the {crew} is on a page, the step shows a small live picture, and you can take over",
        "Record a bug once in the browser and it's kept as a report, step by step",
      ],
      more: { text: "The browser, in full", to: "how-it-works.md#the-browser" },
    },
    {
      title: "One palette for everything",
      picture: { shot: "palette", alt: "The command palette open over a demo outpost: a search box, and under it a list of things to do, each with its command, then the pages." },
      what: "[[⌘K]] opens a palette that finds commands, pages, settings, conversations, projects, the {crew}, tickets, notes, memory and files.",
      why: "If you remember one key, make it this one.",
      bullets: ["A message that starts with a slash is a command too, like `/new` or `/find`"],
      more: { text: "Every command", to: "commands.md" },
    },
  ],
};
