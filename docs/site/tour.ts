// The Tour: its opening, and its nine chapters in the order a newcomer meets things. Each chapter is
// a file of its own in chapters/. The budgets (scripts/site-build.ts) say how much each may hold.
import type { Tour } from "./shape.ts";
import { run } from "./chapters/run.ts";
import { crew } from "./chapters/crew.ts";
import { missionControl } from "./chapters/mission-control.ts";
import { talk } from "./chapters/talk.ts";
import { memory } from "./chapters/memory.ts";
import { code } from "./chapters/code.ts";
import { away } from "./chapters/away.ts";
import { yourCall } from "./chapters/your-call.ts";
import { outposts } from "./chapters/outposts.ts";

export const TOUR: Tour = {
  eyebrow: "The Tour",
  title: "Ten minutes round an outpost.",
  lede: "Outpost is a small {crew} of Claude agents that takes on your work, on your own machine. This is a walk round one, in the order you'd meet things: a run, the {crew}, where you work, and what it does when you're not looking.",
  length: "About ten minutes.",
  chapters: [run, crew, missionControl, talk, memory, code, away, yourCall, outposts],
  foot: "Outpost. Small, hackable, and built on Claude.",
};
