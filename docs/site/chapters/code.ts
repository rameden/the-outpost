// Chapter 6: work that ends in a pull request. Four stops: what the crew knows of a linked folder,
// a ticket's way to a pull request, bug reports, and /parallel. Held to docs/how-it-works.md
// ("Tickets" under "The page", "Bug reports" under "The browser", "Code" and "A worktree per
// writing quest" under "Under the hood"), docs/safety.md ("Commits, pushes and pull requests") and
// src/services/code/repomap.service.ts, src/services/projects/questtrees.service.ts and
// src/services/run/panel.service.ts.
import type { Chapter } from "../shape.ts";

export const code: Chapter = {
  id: "code",
  title: "Your code and tickets",
  lede: "For work that ends in a pull request.",
  stops: [
    {
      title: "It knows the code",
      picture: { shot: "folders", alt: "Settings, Folders, in a demo outpost. One linked folder is open: its path, that it is on the branch main and can be edited, and the check that runs after a change, npm test." },
      what: "Link a folder and the outpost parses its source on this machine. Whoever takes a coding {quest} starts with a map of the definitions most likely to matter.",
      why: "Less time is spent finding the right file.",
      bullets: [
        "{Quests} that would write to one repository at once each get a git worktree",
        "Finished work lands in your folder as uncommitted edits, with Diff and Undo",
      ],
      more: { text: "Code, in full", to: "how-it-works.md#code-and-projects" },
    },
    {
      title: "Ticket to pull request",
      picture: { shot: "tickets", alt: "The Tickets page in a demo outpost: five made-up tickets as cards, each with its key, title, label and whether it's to do, in progress or done, under the buttons Start a ticket and New ticket." },
      what: "An outpost keeps tickets of its own, and lists Jira's and Linear's beside them once they're connected.",
      why: "Start work from a ticket, and the plan and the change stay tied to it.",
      bullets: [
        "Commit, Push and Open a pull request are buttons you press",
        "{The @scribe} drafts the commit message and the pull request's description",
      ],
      more: { text: "Tickets, in full", to: "how-it-works.md#tickets" },
    },
    {
      title: "Bug reports",
      picture: { shot: "bug-report", alt: "A bug report open in a demo outpost's browser pane. It says what happened and what was expected, shows four screenshots along a line of the steps taken, the last one large, and has a button, Draft a ticket. The page reported on is made up." },
      what: "Press Record in the outpost's browser and it keeps what you do as a report: each click and key, a picture after every step, the console and the requests.",
      why: "Show a bug once instead of describing it.",
      bullets: [
        "A password field is kept without its value",
        "{The @wizard} can replay a report and write a test from it",
      ],
      more: { text: "Bug reports, in full", to: "how-it-works.md#the-browser" },
    },
    {
      title: "Second opinions",
      picture: { shot: "parallel", alt: "A conversation in a demo outpost where one question went to three of the crew at once. The log shows the three finishing, and under it the planner compares them in a table and says where they disagree." },
      what: "`/parallel` sends one brief to several of the {crew} at once, or to one of them on several models. Each works alone and can only read.",
      why: "For a decision worth more than one view, before anything changes.",
      bullets: ["{The @quartermaster} then compares what came back, in one reply"],
      more: { text: "Second opinions, in full", to: "how-it-works.md#second-opinions" },
    },
  ],
  close: { text: "On film: one ticket, from the ask to a reviewed pull request.", more: { text: "Watch One ticket", to: "films#one-ticket" } },
};
