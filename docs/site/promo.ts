// The Promo page: five sections. The crew's row and the install steps are drawn from the same facts
// as the Tour's (crew.ts, install.ts, and the code). The other sections are their headings only:
// phase 2 of the rebuild writes them. The four beats already have their picture, the first look at
// the product itself.
import type { Promo } from "./shape.ts";

export const PROMO: Promo = {
  sections: [
    {
      id: "top",
      eyebrow: "A {crew} of Claude agents, on your machine",
      title: "Your outpost. Your {crew}. Your call.",
      lede: "Ask once. A planner turns it into a plan and waits for your OK. Specialists work it several at a time, a reviewer checks what changed, and nothing leaves without your click.",
      stub: true,
    },
    {
      id: "beats",
      eyebrow: "How it goes",
      title: "One ask. Four beats.",
      lede: "Ask, approve, the {crew} works, you decide.",
      picture: { shot: "plan", alt: "A plan waiting for your OK: three numbered steps, each with who will do it, over the buttons Approve and start, Approve, start later and Request changes." },
      stub: true,
    },
    {
      id: "crew",
      eyebrow: "The {crew}",
      title: "{#Crew} specialists who stay in their trade.",
      lede: "Each has a fixed role, a memory of its own and its own limits. Ask one for work outside its trade and it names the teammate who should do it.",
      piece: "crew",
      close: "{#Packs} theme packs rename them (a starship, a newsroom, a pirate ship), and you can add {crew} members of your own.",
    },
    {
      id: "why",
      eyebrow: "Why you'd want one",
      title: "It works like a team you trust, not a chat you watch.",
      lede: "It asks before it acts. It remembers. It keeps going while you're away.",
      stub: true,
    },
    {
      id: "get",
      eyebrow: "Get Outpost",
      title: "{#Steps} commands to your first outpost.",
      lede: "Outpost is free and open source. You pay only for the model calls, the same as using Claude yourself.",
      piece: "install",
    },
  ],
  foot: "Outpost. Your outpost. Your {crew}. Your call.",
};
