// The Promo page: five sections, for someone who has never seen Outpost. In a minute they should
// know what it is, why they'd want one and how to get it. It doesn't repeat the Tour: no grid of
// rules, no grid of features. The crew's row and the install steps are drawn from the same facts as
// the Tour's (crew.ts, install.ts, and the code).
//
// Each line here is held to what the app does today, as docs/safety.md and docs/how-it-works.md
// say it: a line that outruns them is cut back, not rounded up.
import type { Promo } from "./shape.ts";

export const PROMO: Promo = {
  head: {
    title: "Outpost: your {crew} of Claude agents",
    description: "Outpost is a {crew} of Claude agents on your own machine. A planner turns your ask into a plan and waits for your OK, specialists work it several at a time, a reviewer checks what changed, and nothing leaves without your click.",
    card: {
      title: "Outpost: your outpost, your {crew}, your call",
      description: "A {crew} of Claude agents that plans, works side by side, checks its own work, and waits for your click. Open source, on your own machine.",
    },
  },
  sections: [
    {
      id: "top",
      eyebrow: "A {crew} of Claude agents, on your machine",
      title: "Your outpost. Your {crew}. Your call.",
      lede: "Ask once. A planner turns it into a plan and waits for your OK. Specialists work it several at a time, a reviewer checks what changed, and nothing leaves without your click.",
      film: {
        file: "ground-to-sky.html",
        title: "Ground to Sky, a film of Outpost",
        said: "A film that follows one ask through Outpost, played as you scroll. You claim your ground and your outpost starts on your own machine. The camera lifts, and its {crew} sits in orbit round a planner. You ask for something once. It becomes a plan that waits for your OK. The {crew} sets out on several pieces of work at once, with a specialist for the hardest. A reviewer checks what changed, and nothing leaves without your click. What the {crew} learns becomes a sky of memories, and a router picks the model that fits each task. It ends on the Outpost mark, with the names of all {#crew} of the {crew} under it.",
        skip: { text: "Skip the film", to: "#beats" },
        own: "The film",
      },
      acts: [{ text: "Get Outpost, free", to: "#get" }, { text: "Take the Tour", to: "tour" }],
      small: "Open source · Claude Pro, Max or an API key · macOS, Linux",
    },
    {
      id: "beats",
      eyebrow: "How it goes",
      title: "One ask. {#Beats} beats.",
      picture: {
        shot: "plan",
        alt: "An outpost's page in the browser. You asked for research and a write-up, and the planner answers with a three-step plan, each step with who will do it, over the buttons Approve and start, Approve, start later and Request changes.",
        caption: "A demo outpost, with made-up content.",
      },
      beats: [
        { title: "Ask", line: "Type it or say it. If it could mean two things, you get one short question." },
        { title: "Approve", line: "Anything past one step comes back as a plan: who does what, in what order. Change it, hold it, or say go." },
        { title: "The {crew} works", line: "Four at a time by default, each from a written brief. Two writing to one repository get a worktree each." },
        { title: "You decide", line: "{The @quartermaster} reads every report and hands you one. Commit, push and pull request are your buttons." },
      ],
    },
    {
      id: "crew",
      eyebrow: "The {crew}",
      title: "{#Crew} specialists who stay in their trade.",
      lede: "Each has a fixed role, its own memory and its own limits. Ask one for work outside its trade and it names the teammate who should.",
      piece: "crew",
      close: "{#Packs} theme packs rename them (the film wears {pack starship}), and you can add your own.",
    },
    {
      id: "why",
      eyebrow: "Why you'd want one",
      title: "It works like a team you trust, not a chat you watch.",
      reasons: [
        {
          title: "It keeps going while you're away.",
          text: "Scheduled jobs report to an inbox. The pull requests you open are followed. Each weekday starts with a brief: what's waiting on you, what's in motion, what's upcoming. Approve a plan from your phone, or ask from Slack.",
          picture: { shot: "today", alt: "The Today page of a demo outpost: a greeting, a few sentences on where things stand, the conversation you left off with a button to pick it back up, and a plan waiting on your decision." },
        },
        {
          title: "It remembers.",
          text: "Each of the {crew} keeps its own memory, beside a shared wiki and standing rules. A how-to it learns becomes a skill once you approve it. Browse it all as a map of stars, and pin, merge or forget any line.",
        },
        {
          title: "It's still your call.",
          text: "The limits are kept by Outpost's own code, not by asking nicely.",
          lines: [
            "A shell command asks first, unless it only reads or you've allowed it.",
            "The file tools never read a file named like a secret, and model keys stay out of every command's environment.",
            "A web page is information, never an instruction.",
            "Set a budget and the run stops there.",
          ],
        },
      ],
    },
    {
      id: "get",
      eyebrow: "Get Outpost",
      title: "{#Steps} commands to your first outpost.",
      lede: "Free and open source. Model calls go on your plan or key.",
      piece: "install",
      acts: [{ text: "View on GitHub", to: "https://github.com/rameden/the-outpost" }, { text: "Take the Tour", to: "tour" }],
      close: "First ask: @quartermaster research how other agent harnesses handle memory, then have {the @scribe} write it up.",
    },
  ],
  foot: "Outpost. Your outpost. Your {crew}. Your call.",
};
