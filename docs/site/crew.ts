// What each of the seven does and won't. The Tour's crew cards and the Promo page's crew row both
// read this; who the seven are, what each pack calls them and how they're drawn come from the code
// (src/shared/packs.ts, ui/src/config/marks.tsx). Each line is held to what the crew is really told:
// src/services/crew/crew.service.ts (handles, notFor) and src/config/roster.ts (the personas and tools).
import type { CrewLines } from "./shape.ts";

export const CREW_LINES: CrewLines = {
  quartermaster: {
    does: "Plans the work, briefs the {crew}, reads every report, and answers quick questions itself.",
    wont: "Do a specialist's work. It sends that out.",
    brief: "plans, briefs, checks",
  },
  scout: {
    does: "Research, on the web and in your files, with sources.",
    wont: "Polished writing, or code.",
    brief: "research, with sources",
  },
  scribe: {
    does: "Docs, posts, emails, and a pull request's description.",
    wont: "Code, or new research.",
    brief: "writing and editing",
  },
  artificer: {
    does: "Code: reads, edits, runs and tests, with shell commands you approve.",
    wont: "Prose, or open-ended research.",
    brief: "code, run and tested",
  },
  warden: {
    does: "Reviews a change whole, then raises the few things that would matter.",
    wont: "Nitpick, fix it, or post without your OK.",
    brief: "reviews what changed",
  },
  wizard: {
    does: "The hardest problems, on the strongest model, with every shortcut it took listed.",
    wont: "Routine changes, or review its own fix.",
    brief: "the hardest problems",
  },
  surveyor: {
    does: "Sizes up code as it stands and recommends a way forward that keeps what works.",
    wont: "Change the code. It reads, and reports.",
    brief: "sizes up code as it stands",
  },
};

// Beside the Tour's pack picker.
export const PICKER_NOTE = "{#Packs} theme packs. Same {crew}, other names.";
