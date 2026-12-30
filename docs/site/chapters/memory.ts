// Chapter 5: what an outpost keeps between runs. Three stops (memory, rules, skills) and the
// constellation, which the film shows better than a fourth stop would, so the film closes the
// chapter and carries it. Held to docs/how-it-works.md ("Memory", "Rules" under "Under the hood")
// and to src/services/memory/, src/stores/rules.store.ts and src/services/skills/.
import type { Chapter } from "../shape.ts";
import { CONSTELLATION } from "../films.ts";

export const memory: Chapter = {
  id: "memory",
  title: "What it remembers",
  lede: "An outpost gets better at your work because it keeps what it learns, in files you can read, correct and forget.",
  stops: [
    {
      title: "Memory",
      picture: { shot: "memory", alt: "The Memory page in a demo outpost, open on one of the crew. Their four notes are listed newest first, each with its date, under a count of how much of the memory is used." },
      what: "Each of the {crew} keeps notes of their own, beside a wiki they all share: facts from you, and what the {crew} found, with sources.",
      why: "The next {quest} starts from what the last one learned.",
      bullets: [
        "Recall finds old notes by word and by meaning, on this machine",
        "When a memory fills up, a shorter draft waits for your yes",
      ],
      more: { text: "Memory, in full", to: "how-it-works.md#under-the-hood" },
    },
    {
      title: "Rules",
      picture: { shot: "rules", alt: "The same page further down, once there are rules. One rule is in force, with the reason it was made. Under it a card asks whether a second line should become a rule, over the buttons Make it a rule and Turn down." },
      what: "A rule is a short standing line for the outpost, a project or one of the {crew}. Every prompt it applies to carries it in full.",
      why: "Say a thing once and stop repeating it.",
      bullets: [
        "The outpost drafts rules from your corrections, and a draft waits for you",
        "Each place has a cap, so the list stays short",
        "The page counts where each rule held and where it broke",
      ],
      more: { text: "Rules, in full", to: "how-it-works.md#under-the-hood" },
    },
    {
      title: "Skills",
      picture: { shot: "skills", alt: "Settings, Skills, in a demo outpost. The installed skills are tiles, grouped under the crew member each belongs to, with a row shared by everyone." },
      what: "A skill is a how-to for one kind of work, written down once and opened when a task matches.",
      why: "Work you ask for often gets done the same way each time.",
      bullets: [
        "The outpost drafts one when the same kind of work keeps coming back; it goes live when you approve it",
        "Call any skill by name from the message box",
      ],
      more: { text: "Skills, in full", to: "how-it-works.md#under-the-hood" },
    },
  ],
  film: {
    ...CONSTELLATION,
    line: "All of it as a map, which the app draws at `/constellation`: every remembered line is a star that grows as it's used. Pick one to see where it came from, and to merge it, forget it or make it a rule. The film is older than the map: it wears another theme pack's names, and pins a star, which the map no longer does.",
  },
};
