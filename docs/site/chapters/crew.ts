// Chapter 2: the seven, drawn from the code (the cards and the pack picker are the frame's "crew"
// piece; what each does and won't is ../crew.ts), then the two things you can do with a crew.
import type { Chapter } from "../shape.ts";

export const crew: Chapter = {
  id: "crew",
  title: "The {crew}",
  lede: "{#Crew} specialists, each with a fixed role. They grow their memory, but they can't rewrite who they are. Ask one for work outside its trade and it declines in a line, naming the right teammate.",
  piece: "crew",
  stops: [
    {
      title: "One of your own",
      picture: { shot: "crew-draft", alt: "The New crew member dialog in a demo outpost. One line about the job has been drafted into a name, a role, a way of working and an icon, and the button that adds them hasn't been pressed." },
      what: "Describe who you need in a line and the outpost drafts them: a name, a role, what they may do, and a mark for their ring.",
      why: "For a trade the {#crew} don't cover, like design or data.",
      bullets: [
        "You see the whole draft, and change it, before anyone joins",
        "Theme packs rename the {#crew}, never the ones you add",
      ],
      more: { text: "One of your own, in full", to: "how-it-works.md#a-crew-member-of-your-own" },
    },
    {
      title: "Badges",
      picture: { shot: "badges", alt: "A crew member's page in a demo outpost, open on About. Under four figures for their runs is a shelf of badges: the first is earned, with its date, and the others show how far along each is." },
      what: "Each of the {crew} earns badges for work they finish: a first {quest}, a run of them in a row, a long one seen through.",
      why: "They show who has done what, and once earned they're kept.",
      bullets: [
        "Counted from the outpost's own {log} and your ratings",
        "Every theme pack has its own names for them",
      ],
      more: { text: "Badges, in full", to: "how-it-works.md#crew-badges" },
    },
  ],
};
