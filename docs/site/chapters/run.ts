// Chapter 1: one made-up request walked through its five steps (the frame's stepper, with
// docs/site/stepper.ts), the two sentences on how this differs from Claude Code by itself, and the
// film that closes it. The pictures are one conversation in the demo outpost, at five moments
// (scripts/site-shots.ts); each line is held to what the run loop does
// (src/services/run/quartermaster.service.ts, nextstep.service.ts).
import type { Chapter } from "../shape.ts";

export const run: Chapter = {
  id: "run",
  title: "A run, start to finish",
  lede: "Everything else on this page hangs off one loop: you ask, you approve a plan, the {crew} does the work, and one checked report comes back.",
  steps: [
    {
      title: "Ask",
      line: "Type a request, or say it. If it could mean two things, {the @quartermaster} asks one short question before planning.",
      picture: { shot: "ask", alt: "A new conversation in a demo outpost. The message box holds a request for research and a short write-up, not yet sent." },
    },
    {
      title: "Approve the plan",
      line: "Anything past one step comes back as a plan: who does what, in what order. Approve it, ask for changes, or approve it to start later. Nothing starts until you do.",
      picture: { shot: "plan", alt: "The request has come back as a plan of three numbered steps, each with who will do it, over the buttons Approve and start, Approve, start later and Request changes." },
    },
    {
      title: "{Quests} set out",
      line: "Each step goes out as a written brief. Steps that don't need each other run side by side; one that does waits its turn.",
      picture: { shot: "quests", alt: "The same conversation part-way through the run. The plan shows its first step done, the second being worked on and the third still waiting." },
    },
    {
      title: "Reports come home",
      line: "{The @quartermaster} reads every report, and a change whose check fails goes back to whoever wrote it. You get one summary.",
      picture: { shot: "run", alt: "The run is over. The plan shows all three steps done, with how long each took, and under it the planner's messages end with where the finished doc is and what the reviewer asked for." },
    },
    {
      title: "One next step",
      line: "When one obvious move is left, it's a button under the reply: press it and the brief goes straight to whoever will do it. Commit, push and pull request are your buttons too.",
      picture: { shot: "next", alt: "The end of the same conversation. Under the planner's summary is one button that offers the next step, a small fix to the doc." },
    },
  ],
  stops: [],
  close: {
    text: "With Claude Code by itself, you steer one agent turn by turn. Outpost puts a planner in front of it and a reviewer behind it.",
    more: { text: "How a run works, in full", to: "how-it-works.md#under-the-hood" },
  },
  film: {
    file: "whole-sky.html",
    title: "The whole sky",
    length: "1:26",
    still: { shot: "whole-sky" },
    said: "An animated film of Outpost, a minute and a half long. It opens on the star chart: three outposts as planets round a sun, each with its own {crew}, memory and keys. One is picked. Its planner is a sun on topographic ground, and the {crew} are planets on contour-line orbits round it. A request falls into the sun as a star and becomes a plan. Each piece of work leaves as a comet for its planet, and a pilot flies in for the hardest part. The steps join into a trail, and you approve the push from your phone. What was learned rises and settles as stars, and the night shift drafts while the outpost sleeps.",
    line: "The same loop on film, once round an outpost: from the star chart, through the {crew}'s work, into memory and out the other side of the night. In it, whoever takes the hardest part goes by an older name.",
  },
};
