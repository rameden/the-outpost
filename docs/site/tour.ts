// The Tour: its opening, its nine chapters in the order a newcomer meets things, and the five
// questions after them: what a newcomer still asks once they've read the nine, each answered in two
// or three sentences without repeating a stop. Each chapter is a file of its own in chapters/. The
// budgets (scripts/site-build.ts) say how much each may hold.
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
  faq: {
    title: "{#Faq} questions",
    entries: [
      {
        q: "Outpost or Claude Code?",
        a: "Claude Code is one agent you steer, turn by turn. Outpost is a {crew} you brief: it plans, hands the work out, checks it and remembers. If one conversation is doing the job, you don't need Outpost.",
      },
      {
        q: "Does it use my Claude Code settings?",
        a: "No. On a Claude plan the {crew} runs through Claude Code, with none of your own settings, hooks or MCP servers loaded. A folder you link still brings its own `CLAUDE.md` or `AGENTS.md`.",
        more: { text: "Configuration", to: "configuration.md#subscription-or-api-key" },
      },
      {
        q: "Where does my data go?",
        a: "To the model you run it on, to GitHub through your own `gh`, and to the services you connect. Conversations and memory stay in the outpost's folder on your machine. There is no telemetry.",
        more: { text: "Safety", to: "safety.md" },
      },
      {
        q: "Which models does it run on?",
        a: "Claude, on your Pro or Max plan or on an API key. Other providers' models can be connected in Settings, and a confidential project is never sent to one you haven't approved.",
        more: { text: "Configuration", to: "configuration.md#subscription-or-api-key" },
      },
      {
        q: "How do I keep it up to date?",
        a: "Press Updates on the star chart. It moves the checkout forward to the newest `main` and builds it, never overwrites what you've committed or edited, and asks first if a run is going.",
        more: { text: "Outposts", to: "outposts.md" },
      },
    ],
  },
  foot: "Outpost. Small, hackable, and built on Claude.",
};
